/**
 * シートの見た目。メニュー「シートを初期化」のたびに当て直す。
 * 色の見本（hex・規則の色・既定の色の背景）は paintColors_ が後から塗る。
 */

const STYLE = {
  font: 'Noto Sans JP',
  mono: 'Roboto Mono',
  ink: '#1f2937',
  muted: '#6b7280',
  faint: '#9ca3af',
  zero: '#d1d5db',
  line: '#e5e7eb',
  headBg: '#eef2ff',
  headInk: '#3730a3',
  headLine: '#c7d2fe',
};

/** タイトル規則と色に書式・見本の色を当てる行数（見出しを含む）。入力規則と同じ 200 行目まで。 */
const STYLE_ROWS = 200;

/** 設定・タイトル規則・色・ログの 4 シートに書式を当てる。ないシートは飛ばす。 */
function styleSheets_() {
  const ss = SpreadsheetApp.getActive();
  const styles = [
    [SHEET_SETTINGS, styleSettings_],
    [SHEET_RULES, styleRules_],
    [SHEET_COLORS, styleColors_],
    [SHEET_LOG, styleLog_],
  ];
  for (const [name, fn] of styles) {
    const sheet = ss.getSheetByName(name);
    if (sheet) fn(sheet);
  }
}

function styleSettings_(sheet) {
  const rows = Math.max(sheet.getLastRow(), 2);
  styleTable_(sheet, { cols: 3, rows, tab: '#0ea5e9', widths: [200, 170, 560], rowHeight: 40, center: [2] });
  sheet.getRange(2, 1, rows - 1, 1).setFontWeight('bold');
  muteColumn_(sheet.getRange(2, 3, rows - 1, 1));
}

function styleRules_(sheet) {
  const rows = Math.max(sheet.getLastRow(), STYLE_ROWS);
  styleTable_(sheet, { cols: 6, rows, tab: '#10b981', widths: [56, 104, 230, 210, 120, 380], rowHeight: 32, center: [1, 2, 5] });
  sheet.getRange(2, 3, rows - 1, 1).setFontFamily(STYLE.mono);
  // パターンと変換後タイトルは書いたとおりの文字列で読む（001 や 1-2 が数値・日付にならないように）
  sheet.getRange(2, 3, rows - 1, 2).setNumberFormat('@');
  sheet.getRange(2, 5, rows - 1, 1).setFontWeight('bold');
  muteColumn_(sheet.getRange(2, 6, rows - 1, 1));

  const body = sheet.getRange(2, 1, rows - 1, 6);
  sheet.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule()
      // 同期と同じ判定にそろえる。有効は TRUE か文字列の TRUE、#SKIP は大文字小文字まで一致
      .whenFormulaSatisfied('=AND(OR($A2=TRUE,$A2="TRUE"),EXACT(TRIM($D2),"#SKIP"))')
      .setBackground('#fdecea').setFontColor('#b3261e')
      .setRanges([body]).build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=NOT(OR($A2=TRUE,$A2="TRUE"))')
      .setFontColor(STYLE.faint)
      .setRanges([sheet.getRange(2, 2, rows - 1, 3), sheet.getRange(2, 6, rows - 1, 1)]).build(),
  ]);
}

function styleColors_(sheet) {
  const rows = Math.max(sheet.getLastRow(), STYLE_ROWS);
  styleTable_(sheet, { cols: 3, rows, tab: '#f59e0b', widths: [180, 130, 320], rowHeight: 32, center: [2] });
  sheet.getRange(2, 1, rows - 1, 1).setFontWeight('bold');
  sheet.getRange(2, 2, rows - 1, 1).setFontFamily(STYLE.mono).setFontWeight('bold')
    // 見本の色どうしが線で切れないよう、hex の列だけ白い線にする
    .setBorder(null, null, true, null, null, true, '#ffffff', SpreadsheetApp.BorderStyle.SOLID);
  muteColumn_(sheet.getRange(2, 3, rows - 1, 1));
}

function styleLog_(sheet) {
  const rows = LOG_MAX_ROWS + 1;
  styleTable_(sheet, {
    cols: 7, rows, tab: STYLE.faint, widths: [160, 120, 64, 64, 64, 180, 640], rowHeight: 30,
    center: [3, 4, 5, 6], wrap: SpreadsheetApp.WrapStrategy.CLIP,
  });
  sheet.getRange(2, 1, rows - 1, 1).setNumberFormat('yyyy/mm/dd hh:mm:ss')
    .setFontFamily(STYLE.mono).setFontSize(9).setFontColor(STYLE.muted);
  muteColumn_(sheet.getRange(2, 7, rows - 1, 1));

  const result = sheet.getRange(2, 6, rows - 1, 1);
  const chip = (rule, bg, ink) => rule.setBackground(bg).setFontColor(ink).setBold(true).setRanges([result]).build();
  const rule = () => SpreadsheetApp.newConditionalFormatRule();
  sheet.setConditionalFormatRules([
    chip(rule().whenTextEqualTo('エラー'), '#fdecea', '#b3261e'),
    chip(rule().whenTextContains('一部'), '#fef7e0', '#8a5a00'),
    chip(rule().whenTextContains('不正'), '#fff4e5', '#b45309'),
    chip(rule().whenTextEqualTo('OK'), '#e6f4ea', '#137333'),
    rule().whenNumberEqualTo(0).setFontColor(STYLE.zero).setRanges([sheet.getRange(2, 3, rows - 1, 3)]).build(),
  ]);
}

/**
 * 見出し 1 行と本文からなる表の共通書式。
 * @param {{cols: number, rows: number, tab: string, widths: Array<number>, rowHeight: number, center: Array<number>, wrap?: Object}} o
 *   rows は見出しを含む行数（2 以上）。center は中央ぞろえにする列（1 始まり）
 */
function styleTable_(sheet, { cols, rows, tab, widths, rowHeight, center, wrap = SpreadsheetApp.WrapStrategy.WRAP }) {
  // 行や列を消したシートでも範囲外にならないよう、足りない分を足す
  if (sheet.getMaxRows() < rows) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows());
  if (sheet.getMaxColumns() < cols) sheet.insertColumnsAfter(sheet.getMaxColumns(), cols - sheet.getMaxColumns());
  sheet.setHiddenGridlines(true).setTabColor(tab).setFrozenRows(1);
  const all = sheet.getRange(1, 1, rows, cols);
  all.clearFormat()
    .setFontFamily(STYLE.font).setFontSize(10).setFontColor(STYLE.ink)
    .setVerticalAlignment('middle').setHorizontalAlignment('left').setWrapStrategy(wrap);

  const head = sheet.getRange(1, 1, 1, cols);
  head.setBackground(STYLE.headBg).setFontColor(STYLE.headInk).setFontWeight('bold')
    .setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP)
    .setBorder(null, null, true, null, null, null, STYLE.headLine, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sheet.setRowHeight(1, 38);

  sheet.getRange(2, 1, rows - 1, cols)
    .setBorder(null, null, true, null, null, true, STYLE.line, SpreadsheetApp.BorderStyle.SOLID);
  sheet.setRowHeights(2, rows - 1, rowHeight);
  for (const c of center) sheet.getRange(1, c, rows, 1).setHorizontalAlignment('center');
  widths.forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** 説明・メモの列：小さめの灰色。 */
function muteColumn_(range) {
  range.setFontSize(9).setFontColor(STYLE.muted);
}
