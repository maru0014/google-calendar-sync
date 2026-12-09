/**
 * 起動口（トリガー・メニュー）と設定の読み込み。
 */

var SHEET_SETTINGS = '設定';
var SHEET_RULES = 'タイトル規則';
var SHEET_LOG = 'ログ';
var DEFAULT_OWNER = 'gcal-sync-a2b';

/** すべての起動はここを通す。失敗はログに書いてから投げ直し、GAS の失敗通知メールに届ける。 */
function run_(reason) {
  try {
    return syncAll(reason);
  } catch (err) {
    try {
      writeLog_({ reason: reason, error: String((err && err.stack) || err) });
    } catch (_) {
      // ログの失敗で元の例外を隠さない
    }
    throw err;
  }
}

/** A の更新時トリガー（インストール型）。 */
function onCalendarUpdated() { run_('trigger'); }

/** 日次の時間主導トリガー。 */
function dailySync() { run_('daily'); }

/** 打ち切り・取りこぼしのあとに 1 回だけ動くトリガー。 */
function resyncOnce() {
  deleteTriggersOf_('resyncOnce');
  run_('rerun');
}

/** メニュー「全件再同期」。 */
function menuResync() {
  var done = run_('menu');
  SpreadsheetApp.getActive().toast(done
    ? '全件再同期が終わりました。結果は「ログ」シートを見てください。'
    : '別の同期が実行中か、時間内に終わりませんでした。1 分後に続きを照合します。', '同期');
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('同期')
    .addItem('接続設定…', 'showConnectionDialog')
    .addItem('全件再同期', 'menuResync')
    .addItem('トリガー設定', 'setupTriggers')
    .addSeparator()
    .addItem('シートを初期化', 'initSheets')
    .addToUi();
}

/**
 * @typedef {Object} Config
 * @property {string}  sourceId      A のカレンダー ID（スクリプトプロパティ SOURCE_CALENDAR_ID）
 * @property {string}  targetId      B のカレンダー ID（スクリプトプロパティ TARGET_CALENDAR_ID）
 * @property {string}  owner         目印 syncOwner の値（スクリプトプロパティ SYNC_OWNER。既定 gcal-sync-a2b）
 * @property {boolean} dryRun        スクリプトプロパティ DRY_RUN。true なら操作をログに書くだけ
 * @property {number}  days          同期範囲の日数（シート「設定」）
 * @property {string}  defaultTitle  規則に当たらないときのタイトル
 * @property {boolean} copyOof       不在（outOfOffice）を転記するか
 * @property {boolean} copyFocus     サイレント（focusTime）を転記するか
 * @property {boolean} copyTentative 未回答・仮を転記するか
 * @property {boolean} caseSensitive 照合で大文字小文字を区別するか
 * @property {boolean} logZero       変更 0 件の実行もログに書くか
 */

/** @return {Config} */
function loadConfig_() {
  var props = PropertiesService.getScriptProperties();
  var sourceId = props.getProperty('SOURCE_CALENDAR_ID');
  var targetId = props.getProperty('TARGET_CALENDAR_ID');
  if (!sourceId || !targetId) {
    throw new Error('A と B のカレンダーが設定されていません。メニュー「同期 → 接続設定…」で設定してください。');
  }
  if (sourceId === targetId) throw new Error('A と B に同じカレンダー ID が設定されています。');
  var s = readSettings_();
  var days = Number(s['同期日数']);
  return {
    sourceId: sourceId,
    targetId: targetId,
    owner: props.getProperty('SYNC_OWNER') || DEFAULT_OWNER,
    dryRun: String(props.getProperty('DRY_RUN')).toLowerCase() === 'true',
    days: days > 0 ? Math.min(days, 365) : 90,
    defaultTitle: String(s['既定タイトル'] || '').trim() || '予定あり',
    copyOof: bool_(s['不在を転記'], true),
    copyFocus: bool_(s['サイレントを転記'], true),
    copyTentative: bool_(s['未回答・仮を転記'], true),
    caseSensitive: bool_(s['大文字小文字を区別'], false),
    logZero: bool_(s['0件の実行もログに書く'], false),
  };
}

/** シート「設定」の A 列をキー、B 列を値として読む。 */
function readSettings_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_SETTINGS);
  var out = {};
  if (!sheet || sheet.getLastRow() < 1) return out;
  sheet.getRange(1, 1, sheet.getLastRow(), 2).getValues().forEach(function (r) {
    if (r[0] !== '') out[String(r[0]).trim()] = r[1];
  });
  return out;
}

/** シート「タイトル規則」を読み、規則と不正な行のエラーを返す。 */
function loadRules_(cfg) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_RULES);
  if (!sheet || sheet.getLastRow() < 2) return { rules: [], errors: [] };
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  return parseRules(rows, cfg.caseSensitive);
}

function bool_(v, dflt) {
  if (v === true || v === false) return v;
  var s = String(v == null ? '' : v).trim().toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  return dflt;
}
