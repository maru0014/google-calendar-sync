/**
 * シート「ログ」への記録。1,000 行を超えたら古い行から消す。
 */

var LOG_MAX_ROWS = 1000;
var LOG_HEADER = ['日時', '起動', '作成', '更新', '削除', '結果', '詳細'];
var CELL_MAX = 40000;

/**
 * @param {{reason: string, n?: Object, done?: boolean, errors?: Array<string>, error?: string, detail?: string}} e
 */
function writeLog_(e) {
  var sheet = getOrCreateLogSheet_();
  var n = e.n || { insert: 0, update: 0, remove: 0 };
  var result;
  if (e.error) result = 'エラー';
  else if (e.done === false) result = '一部（続きは 1 分後）';
  else if (e.errors && e.errors.length) result = 'OK（規則の不正あり）';
  else result = 'OK';
  var detail = [e.error, (e.errors || []).join('\n'), e.detail].filter(Boolean).join('\n');
  sheet.appendRow([new Date(), e.reason, n.insert, n.update, n.remove, result, detail.slice(0, CELL_MAX)]);
  var excess = sheet.getLastRow() - 1 - LOG_MAX_ROWS;
  if (excess > 0) sheet.deleteRows(2, excess);
}

function getOrCreateLogSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(SHEET_LOG);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_LOG);
    sheet.appendRow(LOG_HEADER);
    sheet.setFrozenRows(1);
  }
  return sheet;
}
