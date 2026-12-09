/**
 * 初期設定：シートの用意、事前確認、トリガーの作り直し。
 */

const SETTINGS_DEFAULTS = [
  ['既定タイトル', '予定あり'],
  ['既定の色', ''],
  ['同期日数', 90],
  ['大文字小文字を区別', false],
  ['不在を転記', true],
  ['サイレントを転記', true],
  ['未回答・仮を転記', true],
  ['0件の実行もログに書く', false],
];

/** メニュー「シートを初期化」。足りないシートと設定行だけを追加する。既存の値は変えない。 */
function initSheets() {
  const ss = SpreadsheetApp.getActive();

  const settings = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  const current = readSettings_();
  for (const kv of SETTINGS_DEFAULTS) {
    const [key] = kv;
    if (key in current) continue;
    settings.appendRow(kv);
    if (key === '既定の色') settings.getRange(settings.getLastRow(), 2).setDataValidation(colorValidation_());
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
    rules.getRange('A2:E2').setValues([[false, '部分一致', '定例', '打ち合わせ', '']]);
  }

  getOrCreateLogSheet_();
}

/** メニュー「トリガー設定」。確認してから、トリガーを消して作り直す。何度実行しても同じ結果になる。 */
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
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onCalendarUpdated')
    .forUserCalendar(cfg.sourceId).onEventUpdated().create();
  ScriptApp.newTrigger('dailySync')
    .timeBased().atHour(4).everyDays(1).create();
  run_('setup'); // 初回の全件照合
  SpreadsheetApp.getActive().toast('トリガーを作り直し、全件照合しました。', '同期');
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

/** 予定の色のプルダウン。空欄はカレンダーの色。 */
function colorValidation_() {
  return SpreadsheetApp.newDataValidation()
    .requireValueInList(EVENT_COLORS.map((c) => c.name), true)
    .setAllowInvalid(false)
    .build();
}
