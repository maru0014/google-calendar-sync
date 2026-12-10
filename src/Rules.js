/**
 * タイトル変換規則。シート「タイトル規則」の行を解釈し、A のタイトルから B のタイトルを決める。
 * GAS とテスト（node の vm）の両方で読み込むため、GAS 固有の API は使わない。
 */

const SKIP = '#SKIP';
const RULE_METHODS = ['部分一致', '完全一致', '正規表現'];
// JS の正規表現には時間制限がない。A のタイトルには外部の人の招待の件名も入るので、
// 破滅的なバックトラックの典型（量指定子を付けたグループの中にも量指定子）を拒む。
// 照合する文字列は切らない（切ると #SKIP の規則が長いタイトルで外れ、隠すはずの予定が B に出る）
const NESTED_QUANTIFIER = /\([^()]*[+*}][^()]*\)\s*(?:[+*]|\{\d+,)/;

// 「色」シートの初期値。B に最初からあるラベル（予定の色）24 色の hex。名前は 11 色だけ日本語 UI の表示名を入れ、
// 残りは空欄にしておく（名前が空の行は使わない）
const DEFAULT_COLORS = [
  ['ラベンダー', '#7986cb'], ['セージ', '#33b679'], ['ブドウ', '#8e24aa'], ['フラミンゴ', '#e67c73'],
  ['バナナ', '#f6bf26'], ['ミカン', '#f4511e'], ['ピーコック', '#039be5'], ['グラファイト', '#616161'],
  ['ブルーベリー', '#3f51b5'], ['バジル', '#0b8043'], ['トマト', '#d50000'],
  ['', '#ad1457'], ['', '#d81b60'], ['', '#ef6c00'], ['', '#f09300'], ['', '#e4c441'], ['', '#c0ca33'],
  ['', '#7cb342'], ['', '#009688'], ['', '#4285f4'], ['', '#b39ddb'], ['', '#9e69af'], ['', '#795548'],
  ['', '#a79b8e'],
];
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * 「色」シートの行（見出しを除く）を、名前から hex（小文字）への対応にする。名前が空の行は使わない。
 * @param {Array<Array<*>>} rows [名前, hex]
 * @return {{palette: Map<string, string>, errors: Array<string>}}
 */
function parseColors(rows) {
  const palette = new Map();
  const errors = [];
  rows.forEach(([rawName, rawHex], i) => {
    const rowNo = i + 2;
    const name = String(rawName ?? '').trim();
    const hex = String(rawHex ?? '').trim().toLowerCase();
    if (name === '') return;
    if (!HEX.test(hex)) { errors.push(`「色」${rowNo} 行目: hex は #RRGGBB の形で書いてください（${rawHex}）`); return; }
    if (palette.has(name)) { errors.push(`「色」${rowNo} 行目: 名前「${name}」が重複しています`); return; }
    palette.set(name, hex);
  });
  return { palette, errors };
}

/**
 * 色の名前を hex に変える。空ならカレンダーの色（null）。「色」シートにない名前なら undefined。
 * @return {string|null|undefined}
 */
function colorHexOf(name, palette) {
  const n = String(name ?? '').trim();
  if (n === '') return null;
  return palette.get(n);
}

/**
 * 規則と既定の色の hex を、B のラベル ID に変える。B に同じ hex のラベルがない色はエラーにする。
 * 規則には label を書き込む。
 * @param {Array<Object>} rules parseRules() の結果
 * @param {?string} defaultHex 既定の色の hex（null ならカレンダーの色）
 * @param {Array<{id: string, backgroundColor: string}>} eventLabels B の labelProperties.eventLabels
 * @return {{defaultLabel: (string|null), errors: Array<string>}}
 */
function assignLabels(rules, defaultHex, eventLabels) {
  const byHex = new Map();
  for (const l of eventLabels || []) {
    const hex = String(l.backgroundColor || '').toLowerCase();
    if (!byHex.has(hex)) byHex.set(hex, l.id);
  }
  const errors = [];
  const missing = (hex, where) =>
    errors.push(`${where}: B に ${hex} の色がありません。B のオーナーに、予定の色メニューから ${hex} を独自の色として足してもらってください`);
  for (const r of rules) {
    r.label = null;
    if (!r.color) continue;
    if (byHex.has(r.color)) r.label = byHex.get(r.color);
    else missing(r.color, `タイトル規則 ${r.row} 行目`);
  }
  let defaultLabel = null;
  if (defaultHex) {
    if (byHex.has(defaultHex)) defaultLabel = byHex.get(defaultHex);
    else missing(defaultHex, '設定「既定の色」');
  }
  return { defaultLabel, errors };
}

/** 大文字小文字を区別しないときは、全角半角もそろえる（NFKC）。 */
function norm(s, caseSensitive) {
  const t = String(s);
  return caseSensitive ? t : t.normalize('NFKC').toLowerCase();
}

/**
 * シートの行（見出しを除く）を規則に変換する。
 * @param {Array<Array<*>>} rows [有効, 照合方法, パターン, 変換後タイトル, 色]
 * @param {boolean} caseSensitive
 * @param {Map<string, string>} [palette] parseColors() の palette
 * @return {{rules: Array<Object>, errors: Array<string>}}
 */
function parseRules(rows, caseSensitive, palette = new Map()) {
  const rules = [];
  const errors = [];
  rows.forEach((row, i) => {
    const rowNo = i + 2; // 見出しが 1 行目
    const [rawEnabled, rawMethod, rawPattern, rawOutput, colorName] = row;
    const enabled = rawEnabled === true || String(rawEnabled).toUpperCase() === 'TRUE';
    const method = String(rawMethod || '').trim();
    const pattern = String(rawPattern ?? '');
    const output = String(rawOutput ?? '');
    if (!enabled) return;
    if (!method && !pattern && !output) return; // 空行
    if (!RULE_METHODS.includes(method)) { errors.push(`${rowNo} 行目: 照合方法が不正です（${method}）`); return; }
    if (pattern === '') { errors.push(`${rowNo} 行目: パターンが空です`); return; }
    if (output.trim() === '') { errors.push(`${rowNo} 行目: 変換後タイトルが空です`); return; }
    const color = colorHexOf(colorName, palette);
    if (color === undefined) { errors.push(`${rowNo} 行目: 色「${colorName}」が「色」シートにありません`); return; }
    const rule = { row: rowNo, method, output, color, label: null, cs: caseSensitive };
    if (method === '正規表現') {
      if (NESTED_QUANTIFIER.test(pattern)) {
        errors.push(`${rowNo} 行目: 量指定子の入れ子（例: (a+)+）は処理が止まるおそれがあるため使えません`);
        return;
      }
      try {
        rule.regex = new RegExp(pattern, caseSensitive ? '' : 'i');
      } catch (err) {
        errors.push(`${rowNo} 行目: 正規表現が不正です（${err.message}）`);
        return;
      }
    } else {
      rule.key = norm(pattern, caseSensitive);
    }
    rules.push(rule);
  });
  return { rules, errors };
}

/**
 * 上から照合し、最初に当たった規則のタイトルとラベル ID を返す。どれにも当たらなければ既定のタイトルとラベル。
 * 規則の色が空なら既定のラベルを使う。#SKIP のときは title が SKIP になる。
 * @param {{title: string, label: (string|null)}} dflt
 * @return {{title: string, label: (string|null)}}
 */
function resolveRule(title, rules, dflt) {
  for (const r of rules) {
    const out = matchRule(r, title);
    if (out === null) continue;
    if (out.trim() === SKIP) return { title: SKIP, label: null };
    return { title: out, label: r.label || dflt.label };
  }
  return { title: dflt.title, label: dflt.label };
}

/** タイトルだけを返す（resolveRule の簡易版）。 */
function applyRules(title, rules, defaultTitle) {
  return resolveRule(title, rules, { title: defaultTitle, label: null }).title;
}

function matchRule(r, title) {
  if (r.method === '完全一致') return norm(title, r.cs) === r.key ? r.output : null;
  if (r.method === '部分一致') return norm(title, r.cs).includes(r.key) ? r.output : null;
  // フラグは i だけなので lastIndex の影響を受けない
  const m = r.regex.exec(String(title));
  if (!m) return null;
  return r.output.replace(/\$(\$|&|\d{1,2})/g, (_, t) => {
    if (t === '$') return '$';
    if (t === '&') return m[0];
    return m[Number(t)] ?? '';
  });
}
