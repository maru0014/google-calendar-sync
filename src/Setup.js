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
  var failed = checkConnection_(cfg).filter(function (r) { return r.status === 'ng'; });
  if (failed.length) {
    SpreadsheetApp.getUi().alert('トリガーを作れません',
      '接続の確認で ' + failed.length + ' 件の問題がありました。メニュー「同期 → 接続設定…」で直してください。\n\n'
      + failed.map(function (r) { return '✗ ' + r.name + ': ' + r.message; }).join('\n\n'),
      SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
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
