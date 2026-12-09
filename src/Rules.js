/**
 * タイトル変換規則。シート「タイトル規則」の行を解釈し、A のタイトルから B のタイトルを決める。
 * GAS とテスト（node の vm）の両方で読み込むため、GAS 固有の API は使わない。
 */

var SKIP = '#SKIP';
var RULE_METHODS = ['部分一致', '完全一致', '正規表現'];
// A のタイトルには外部の人の招待の件名も入る。危険なパターンでも処理が長引かないよう、照合する長さを切る
var REGEX_INPUT_MAX = 500;
// JS の正規表現には時間制限がないので、破滅的なバックトラックの典型（量指定子を付けたグループの中にも量指定子）を拒む
var NESTED_QUANTIFIER = /\([^()]*[+*}][^()]*\)\s*(?:[+*]|\{\d+,)/;

/** 大文字小文字を区別しないときは、全角半角もそろえる（NFKC）。 */
function norm(s, caseSensitive) {
  var t = String(s);
  return caseSensitive ? t : t.normalize('NFKC').toLowerCase();
}

/**
 * シートの行（見出しを除く）を規則に変換する。
 * @param {Array<Array<*>>} rows [有効, 照合方法, パターン, 変換後タイトル]
 * @param {boolean} caseSensitive
 * @return {{rules: Array<Object>, errors: Array<string>}}
 */
function parseRules(rows, caseSensitive) {
  var rules = [];
  var errors = [];
  rows.forEach(function (row, i) {
    var rowNo = i + 2; // 見出しが 1 行目
    var enabled = row[0] === true || String(row[0]).toUpperCase() === 'TRUE';
    var method = String(row[1] || '').trim();
    var pattern = String(row[2] == null ? '' : row[2]);
    var output = String(row[3] == null ? '' : row[3]);
    if (!enabled) return;
    if (!method && !pattern && !output) return; // 空行
    if (RULE_METHODS.indexOf(method) < 0) { errors.push(rowNo + ' 行目: 照合方法が不正です（' + method + '）'); return; }
    if (pattern === '') { errors.push(rowNo + ' 行目: パターンが空です'); return; }
    if (output.trim() === '') { errors.push(rowNo + ' 行目: 変換後タイトルが空です'); return; }
    var rule = { row: rowNo, method: method, output: output, cs: caseSensitive };
    if (method === '正規表現') {
      if (NESTED_QUANTIFIER.test(pattern)) {
        errors.push(rowNo + ' 行目: 量指定子の入れ子（例: (a+)+）は処理が止まるおそれがあるため使えません');
        return;
      }
      try {
        rule.regex = new RegExp(pattern, caseSensitive ? '' : 'i');
      } catch (err) {
        errors.push(rowNo + ' 行目: 正規表現が不正です（' + err.message + '）');
        return;
      }
    } else {
      rule.key = norm(pattern, caseSensitive);
    }
    rules.push(rule);
  });
  return { rules: rules, errors: errors };
}

/** 上から照合し、最初に当たった規則の出力を返す。どれにも当たらなければ既定タイトル。 */
function applyRules(title, rules, defaultTitle) {
  for (var i = 0; i < rules.length; i++) {
    var out = matchRule(rules[i], title);
    if (out !== null) return out.trim() === SKIP ? SKIP : out;
  }
  return defaultTitle;
}

function matchRule(r, title) {
  if (r.method === '完全一致') return norm(title, r.cs) === r.key ? r.output : null;
  if (r.method === '部分一致') return norm(title, r.cs).indexOf(r.key) >= 0 ? r.output : null;
  // フラグは i だけなので lastIndex の影響を受けない
  var m = r.regex.exec(String(title).slice(0, REGEX_INPUT_MAX));
  if (!m) return null;
  return r.output.replace(/\$(\$|&|\d{1,2})/g, function (_, t) {
    if (t === '$') return '$';
    if (t === '&') return m[0];
    var g = m[Number(t)];
    return g === undefined ? '' : g;
  });
}
