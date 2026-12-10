/**
 * シート「ログ」への記録。1,000 行を超えたら古い行から消す。
 */

const LOG_MAX_ROWS = 1000;
const LOG_HEADER = ['日時', '起動', '作成', '更新', '削除', '結果', '詳細'];
const CELL_MAX = 40000;

/**
 * @param {{reason: string, n?: Object, done?: boolean, errors?: Array<string>, error?: string, detail?: string}} e
 */
function writeLog_({ reason, n = { insert: 0, update: 0, remove: 0 }, done, errors = [], error, detail }) {
  const sheet = getOrCreateLogSheet_();
  let result;
  if (error) result = 'エラー';
  else if (done === false) result = '一部（続きは 1 分後）';
  else if (errors.length) result = 'OK（規則の不正あり）';
  else result = 'OK';
  const text = [error, errors.join('\n'), detail].filter(Boolean).join('\n');
  sheet.appendRow([new Date(), reason, n.insert, n.update, n.remove, result, text.slice(0, CELL_MAX)]);
  const excess = sheet.getLastRow() - 1 - LOG_MAX_ROWS;
  if (excess > 0) {
    // 行を消すと条件付き書式の範囲が縮むので、値だけを上へ詰めて末尾を空にする
    const cols = LOG_HEADER.length;
    const keep = sheet.getRange(2 + excess, 1, LOG_MAX_ROWS, cols).getValues();
    sheet.getRange(2, 1, LOG_MAX_ROWS, cols).setValues(keep);
    sheet.getRange(2 + LOG_MAX_ROWS, 1, excess, cols).clearContent();
  }
}

function getOrCreateLogSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(SHEET_LOG);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_LOG);
    sheet.appendRow(LOG_HEADER);
    sheet.setFrozenRows(1);
  }
  return sheet;
}
