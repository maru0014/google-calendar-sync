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

// Google カレンダーの予定の色（events.colorId）。名前は日本語 UI の表示名
const EVENT_COLORS = [
  { id: '1', name: 'ラベンダー', hex: '#7986cb' },
  { id: '2', name: 'セージ', hex: '#33b679' },
  { id: '3', name: 'ブドウ', hex: '#8e24aa' },
  { id: '4', name: 'フラミンゴ', hex: '#e67c73' },
  { id: '5', name: 'バナナ', hex: '#f6bf26' },
  { id: '6', name: 'ミカン', hex: '#f4511e' },
  { id: '7', name: 'ピーコック', hex: '#039be5' },
  { id: '8', name: 'グラファイト', hex: '#616161' },
  { id: '9', name: 'ブルーベリー', hex: '#3f51b5' },
  { id: '10', name: 'バジル', hex: '#0b8043' },
  { id: '11', name: 'トマト', hex: '#d50000' },
];

/**
 * 色の名前を colorId に変える。空ならカレンダーの色（null）。知らない名前なら undefined。
 * @return {string|null|undefined}
 */
function colorIdOf(name) {
  const n = String(name ?? '').trim();
  if (n === '') return null;
  const c = EVENT_COLORS.find((x) => x.name === n);
  return c ? c.id : undefined;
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
 * @return {{rules: Array<Object>, errors: Array<string>}}
 */
function parseRules(rows, caseSensitive) {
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
    const colorId = colorIdOf(colorName);
    if (colorId === undefined) { errors.push(`${rowNo} 行目: 色の名前が不正です（${colorName}）`); return; }
    const rule = { row: rowNo, method, output, colorId, cs: caseSensitive };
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
 * 上から照合し、最初に当たった規則のタイトルと色を返す。どれにも当たらなければ既定のタイトルと色。
 * 規則の色が空なら既定の色を使う。#SKIP のときは title が SKIP になる。
 * @param {{title: string, colorId: (string|null)}} dflt
 * @return {{title: string, colorId: (string|null)}}
 */
function resolveRule(title, rules, dflt) {
  for (const r of rules) {
    const out = matchRule(r, title);
    if (out === null) continue;
    if (out.trim() === SKIP) return { title: SKIP, colorId: null };
    return { title: out, colorId: r.colorId || dflt.colorId };
  }
  return { title: dflt.title, colorId: dflt.colorId };
}

/** タイトルだけを返す（resolveRule の簡易版）。 */
function applyRules(title, rules, defaultTitle) {
  return resolveRule(title, rules, { title: defaultTitle, colorId: null }).title;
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
