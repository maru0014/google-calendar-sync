/**
 * 初期設定：シートの用意、事前確認、トリガーの作り直し。
 */

var SETTINGS_DEFAULTS = [
  ['既定タイトル', '予定あり'],
  ['同期日数', 90],
  ['大文字小文字を区別', false],
  ['不在を転記', true],
  ['サイレントを転記', true],
  ['未回答・仮を転記', true],
  ['0件の実行もログに書く', false],
];

/** メニュー「シートを初期化」。足りないシートと設定行だけを追加する。既存の値は変えない。 */
function initSheets() {
  var ss = SpreadsheetApp.getActive();

  var settings = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  var current = readSettings_();
  SETTINGS_DEFAULTS.forEach(function (kv) {
    if (!(kv[0] in current)) settings.appendRow(kv);
  });
  settings.getRange(1, 2, settings.getLastRow(), 1).getValues().forEach(function (v, i) {
    if (v[0] === true || v[0] === false) settings.getRange(i + 1, 2).insertCheckboxes();
  });

  var rules = ss.getSheetByName(SHEET_RULES);
  if (!rules) {
    rules = ss.insertSheet(SHEET_RULES);
    rules.appendRow(['有効', '照合方法', 'パターン', '変換後タイトル']);
    rules.setFrozenRows(1);
    rules.getRange('A2:A200').insertCheckboxes();
    rules.getRange('B2:B200').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(RULE_METHODS, true).build());
    rules.getRange('A2:D2').setValues([[false, '部分一致', '定例', '打ち合わせ']]);
  }

  getOrCreateLogSheet_();
}

/** メニュー「トリガー設定」。確認してから、トリガーを消して作り直す。何度実行しても同じ結果になる。 */
function setupTriggers() {
  initSheets();
  var cfg = loadConfig_();
  assertSameTimeZone_(cfg);
  probeWrite_(cfg);
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onCalendarUpdated')
    .forUserCalendar(cfg.sourceId).onEventUpdated().create();
  ScriptApp.newTrigger('dailySync')
    .timeBased().atHour(4).everyDays(1).create();
  run_('setup'); // 初回の全件照合
  SpreadsheetApp.getActive().toast('トリガーを作り直し、全件照合しました。', '同期');
}

/** A・B・スクリプトの TZ が同じでないと、範囲の端の終日予定で作成と削除が毎回起きるので止める。 */
function assertSameTimeZone_(cfg) {
  var script = Session.getScriptTimeZone();
  var a = withRetry_(function () { return Calendar.Calendars.get(cfg.sourceId).timeZone; });
  var b = withRetry_(function () { return Calendar.Calendars.get(cfg.targetId).timeZone; });
  if (a !== script || b !== script) {
    throw new Error('TZ 不一致: スクリプト=' + script + ' A=' + a + ' B=' + b
      + '。B のオーナーに B のタイムゾーンを合わせてもらってください。');
  }
}

/** B に書けるかを、テスト用の予定を作って消して確かめる。 */
function probeWrite_(cfg) {
  if (cfg.dryRun) return;
  var start = new Date(Date.now() + 3600 * 1000);
  var end = new Date(start.getTime() + 15 * 60 * 1000);
  var ev;
  try {
    ev = Calendar.Events.insert({
      summary: '[同期] 書き込み確認',
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
      reminders: { useDefault: false, overrides: [] },
      // 消し損ねても次の照合で消えるように目印を付ける（syncSrc がないので対応なしになる）
      extendedProperties: { private: { syncOwner: cfg.owner } },
    }, cfg.targetId, { sendUpdates: 'none' });
  } catch (err) {
    throw new Error('B に書き込めません。B を A のアカウントに「予定の変更」権限で共有してください。（' + err + '）');
  }
  Calendar.Events.remove(cfg.targetId, ev.id, { sendUpdates: 'none' });
}
