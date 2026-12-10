/**
 * 起動口（トリガー・メニュー）と設定の読み込み。
 * トリガー・メニュー・google.script.run から呼ぶ関数は、GAS が見つけられるよう function 宣言にする。
 */

const SHEET_SETTINGS = '設定';
const SHEET_RULES = 'タイトル規則';
const SHEET_LOG = 'ログ';
const SHEET_COLORS = '色';
const DEFAULT_OWNER = 'gcal-sync-a2b';

/** すべての起動はここを通す。失敗はログに書いてから投げ直し、GAS の失敗通知メールに届ける。 */
function run_(reason) {
  try {
    return syncAll(reason);
  } catch (err) {
    try {
      writeLog_({ reason, error: String(err?.stack || err) });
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
  const done = run_('menu');
  SpreadsheetApp.getActive().toast(done
    ? '全件再同期が終わりました。結果は「ログ」シートを見てください。'
    : '別の同期が実行中か、時間内に終わりませんでした。1 分後に続きを照合します。', '同期');
}

/** 色の見本に関わる列（1 始まりの [最初, 最後]）。ほかの列の編集では塗り直さない。 */
const PAINT_COLUMNS = { [SHEET_COLORS]: [1, 2], [SHEET_RULES]: [5, 5], [SHEET_SETTINGS]: [1, 2] };

/** 単純トリガー。色の名前・hex、規則の色、既定の色を書き換えたら、色の見本を塗り直す。 */
function onEdit(e) {
  const range = e?.range;
  const cols = range && PAINT_COLUMNS[range.getSheet().getName()];
  if (cols && range.getColumn() <= cols[1] && range.getLastColumn() >= cols[0]) paintColors_();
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
 * @property {number}  days          今日から何日先までを同期するか（シート「設定」の同期日数）
 * @property {number}  pastDays      今日から何日前までを同期するか（シート「設定」の過去の同期日数。0 なら今日から）
 * @property {string}  defaultTitle  規則に当たらないときのタイトル
 * @property {string}  defaultColorName 規則で色を決めない予定の色の名前（シート「色」の名前）。空ならカレンダーの色
 * @property {boolean} copyOof       不在（outOfOffice）を転記するか
 * @property {boolean} copyFocus     サイレント（focusTime）を転記するか
 * @property {boolean} copyTentative 未回答・仮を転記するか
 * @property {boolean} caseSensitive 照合で大文字小文字を区別するか
 * @property {boolean} logZero       変更 0 件の実行もログに書くか
 */

/** @return {Config} */
function loadConfig_() {
  const props = PropertiesService.getScriptProperties();
  const sourceId = props.getProperty('SOURCE_CALENDAR_ID');
  const targetId = props.getProperty('TARGET_CALENDAR_ID');
  if (!sourceId || !targetId) {
    throw new Error('A と B のカレンダーが設定されていません。メニュー「同期 → 接続設定…」で設定してください。');
  }
  if (sourceId === targetId) throw new Error('A と B に同じカレンダー ID が設定されています。');
  const s = readSettings_();
  const days = Number(s['同期日数']);
  const pastDays = Math.floor(Number(s['過去の同期日数']));
  return {
    sourceId,
    targetId,
    owner: props.getProperty('SYNC_OWNER') || DEFAULT_OWNER,
    dryRun: String(props.getProperty('DRY_RUN')).toLowerCase() === 'true',
    days: days > 0 ? Math.min(days, 365) : 90,
    pastDays: pastDays > 0 ? Math.min(pastDays, 365) : 0,
    defaultTitle: String(s['既定タイトル'] || '').trim() || '予定あり',
    defaultColorName: String(s['既定の色'] ?? '').trim(),
    copyOof: bool_(s['不在を転記'], true),
    copyFocus: bool_(s['サイレントを転記'], true),
    copyTentative: bool_(s['未回答・仮を転記'], true),
    caseSensitive: bool_(s['大文字小文字を区別'], false),
    logZero: bool_(s['0件の実行もログに書く'], false),
  };
}

/** シート「設定」の A 列をキー、B 列を値として読む。 */
function readSettings_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_SETTINGS);
  const out = {};
  if (!sheet || sheet.getLastRow() < 1) return out;
  for (const [key, value] of sheet.getRange(1, 1, sheet.getLastRow(), 2).getValues()) {
    if (key !== '') out[String(key).trim()] = value;
  }
  return out;
}

/** シート「色」を読み、名前から hex への対応と不正な行のエラーを返す。 */
function loadColors_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_COLORS);
  if (!sheet || sheet.getLastRow() < 2) return { palette: new Map(), errors: [] };
  return parseColors(sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues()); // 名前・hex
}

/** シート「タイトル規則」を読み、規則と不正な行のエラーを返す。 */
function loadRules_(cfg, palette) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_RULES);
  if (!sheet || sheet.getLastRow() < 2) return { rules: [], errors: [] };
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues(); // 有効・照合方法・パターン・変換後タイトル・色
  return parseRules(rows, cfg.caseSensitive, palette);
}

function bool_(v, dflt) {
  if (v === true || v === false) return v;
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  return dflt;
}
