/**
 * 初期設定：シートの用意、事前確認、トリガーの作り直し。
 */

const SETTINGS_DEFAULTS = [
  ['既定タイトル', '予定あり'],
  ['既定の色', ''],
  ['同期日数', 90],
  ['過去の同期日数', 0],
  ['大文字小文字を区別', false],
  ['不在を転記', true],
  ['サイレントを転記', true],
  ['未回答・仮を転記', true],
  ['0件の実行もログに書く', false],
];

/** メニュー「シートを初期化」。足りないシートと設定行だけを追加する。既存の値は変えない。 */
function initSheets() {
  const ss = SpreadsheetApp.getActive();

  if (!ss.getSheetByName(SHEET_COLORS)) {
    const colors = ss.insertSheet(SHEET_COLORS);
    colors.appendRow(['名前', 'hex', 'メモ（同期では読まない）']);
    colors.setFrozenRows(1);
    colors.getRange(2, 1, DEFAULT_COLORS.length, 2).setValues(DEFAULT_COLORS);
  }

  const settings = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  if (settings.getLastRow() === 0) settings.appendRow(['項目', '値', '説明']); // 1 行目は見出し
  const current = readSettings_();
  for (const kv of SETTINGS_DEFAULTS) {
    const [key] = kv;
    if (key in current) continue;
    settings.appendRow(kv);
    if (key === '既定の色') settings.getRange(settings.getLastRow(), 2).setDataValidation(colorValidation_());
    if (key === '過去の同期日数') {
      settings.getRange(settings.getLastRow(), 2).setDataValidation(
        SpreadsheetApp.newDataValidation().requireNumberBetween(0, 365).setAllowInvalid(false).build());
    }
  }
  settings.getRange(1, 2, settings.getLastRow(), 1).getValues().forEach(([v], i) => {
    if (v === true || v === false) settings.getRange(i + 1, 2).insertCheckboxes();
  });

  if (!ss.getSheetByName(SHEET_RULES)) {
    const rules = ss.insertSheet(SHEET_RULES);
    rules.appendRow(['有効', '照合方法', 'パターン', '変換後タイトル', '色', 'メモ（同期では読まない）']);
    rules.setFrozenRows(1);
    rules.getRange('A2:A200').insertCheckboxes();
    rules.getRange('B2:B200').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(RULE_METHODS, true).build());
    rules.getRange('E2:E200').setDataValidation(colorValidation_());
    // 見本。どれも無効で入れる。先に当たった規則が勝つので、除外（#SKIP）を上に置く。
    const samples = [
      [false, '部分一致', '私用', '#SKIP', '', '例: 「私用」を含む予定は B に出さない（除外の規則は上に書く）'],
      [false, '部分一致', '在宅', '在宅勤務', '', '例: 「在宅: 見積書の作成」→ 在宅勤務'],
      [false, '部分一致', '移動', '移動中', '', '例: 「A社へ移動」→ 移動中'],
      [false, '部分一致', '定例', '会議', '', '例: 「A社 定例」→ 会議'],
      [false, '部分一致', '懇親会', '飲み会', '', '例: 「開発部 懇親会」→ 飲み会'],
    ];
    rules.getRange(2, 1, samples.length, samples[0].length).setValues(samples);
  }

  getOrCreateLogSheet_();
  styleSheets_();
  paintColors_(); // 見本の色は書式のあとに塗る
}

/** メニュー「トリガー設定」。確認してから、トリガーを作り直す。何度実行しても同じ結果になる。 */
function setupTriggers() {
  initSheets();
  const cfg = loadConfig_();
  const failed = checkConnection_(cfg).filter((r) => r.status === 'ng');
  if (failed.length) {
    const ui = SpreadsheetApp.getUi();
    ui.alert('トリガーを作れません',
      `接続の確認で ${failed.length} 件の問題がありました。メニュー「同期 → 接続設定…」で直してください。\n\n`
      + failed.map((r) => `✗ ${r.name}: ${r.message}`).join('\n\n'),
      ui.ButtonSet.OK);
    return;
  }
  replaceTriggers_(ScriptApp, {
    onCalendarUpdated: (t) => t.forUserCalendar(cfg.sourceId).onEventUpdated().create(),
    dailySync: (t) => t.timeBased().atHour(4).everyDays(1).create(),
  });
  const done = run_('setup'); // 初回の全件照合
  SpreadsheetApp.getActive().toast(done
    ? 'トリガーを作り直し、全件照合しました。'
    : 'トリガーを作り直しました。全件照合は別の同期が実行中か時間内に終わらなかったため、1 分後に続けます。', '同期');
}

/**
 * 同期のトリガーを作り直す。新しいトリガーをすべて作れてから古いものを消すので、
 * 途中で失敗しても前のトリガーが残り、自動同期は止まらない。失敗したときは作りかけの分を消して投げ直す。
 * 消すのは specs に挙げたハンドラのトリガーだけ。ほかの用途のトリガーと resyncOnce には触らない。
 * @param {GoogleAppsScript.Script.ScriptApp} app
 * @param {Object<string, function(Object): Object>} specs ハンドラ名 → newTrigger(ハンドラ名) を受けて create() まで呼ぶ関数
 */
function replaceTriggers_(app, specs) {
  const handlers = Object.keys(specs);
  const old = app.getProjectTriggers().filter((t) => handlers.includes(t.getHandlerFunction()));
  const created = [];
  try {
    for (const h of handlers) created.push(specs[h](app.newTrigger(h)));
  } catch (e) {
    created.forEach((t) => app.deleteTrigger(t));
    throw e;
  }
  old.forEach((t) => app.deleteTrigger(t));
}

/** A・B・スクリプトの TZ が同じでないと、範囲の端の終日予定で作成と削除が毎回起きるので止める。 */
function assertSameTimeZone_(cfg) {
  const script = Session.getScriptTimeZone();
  const a = withRetry_(() => Calendar.Calendars.get(cfg.sourceId).timeZone);
  const b = withRetry_(() => Calendar.Calendars.get(cfg.targetId).timeZone);
  if (a !== script || b !== script) {
    throw new Error(`TZ 不一致: スクリプト=${script} A=${a} B=${b}。B のオーナーに B のタイムゾーンを合わせてもらってください。`);
  }
}

/** 予定の色のプルダウン。シート「色」の名前から選ぶ。空欄はカレンダーの色。 */
function colorValidation_() {
  const colors = SpreadsheetApp.getActive().getSheetByName(SHEET_COLORS);
  return SpreadsheetApp.newDataValidation()
    .requireValueInRange(colors.getRange('A2:A'), true)
    .setAllowInvalid(false)
    .build();
}

/**
 * 色の見本を塗る。シート「色」の hex のセルと、タイトル規則の「色」・設定の「既定の色」のセルを、その色の背景にする。
 * 条件付き書式では任意の hex を名前から引けないため、スクリプトで塗る。
 */
function paintColors_() {
  const ss = SpreadsheetApp.getActive();
  const colors = ss.getSheetByName(SHEET_COLORS);
  if (!colors) return;
  const { palette } = loadColors_();
  const paint = (range, hexes) => range
    .setBackgrounds(hexes.map((h) => [h || null]))
    .setFontColors(hexes.map((h) => [h ? textColorOn_(h) : null]));

  // 値を消したセルの色も消えるよう、書式と同じ STYLE_ROWS 行目までは毎回塗り直す
  const lastOf = (sheet) => Math.min(sheet.getMaxRows(), Math.max(sheet.getLastRow(), STYLE_ROWS));
  if (lastOf(colors) >= 2) {
    const range = colors.getRange(2, 2, lastOf(colors) - 1, 1);
    paint(range, range.getValues().map(([v]) => {
      const h = String(v).trim().toLowerCase();
      return HEX.test(h) ? h : null;
    }));
  }
  const rules = ss.getSheetByName(SHEET_RULES);
  if (rules && lastOf(rules) >= 2 && rules.getMaxColumns() >= 5) {
    const range = rules.getRange(2, 5, lastOf(rules) - 1, 1);
    paint(range, range.getValues().map(([v]) => colorHexOf(v, palette) || null));
  }
  const settings = ss.getSheetByName(SHEET_SETTINGS);
  if (settings && settings.getLastRow() >= 1) {
    settings.getRange(1, 1, settings.getLastRow(), 2).getValues().forEach(([key, v], i) => {
      if (String(key).trim() === '既定の色') paint(settings.getRange(i + 1, 2), [colorHexOf(v, palette) || null]);
    });
  }
}

/** 背景色の上で読みやすい文字色（白か黒）。 */
function textColorOn_(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#000000' : '#ffffff';
}
