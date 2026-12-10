const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const g = load(['Rules.js']);
const rules = (rows, cs = false) => g.parseRules(rows, cs);

test('上から照合し、最初に当たった行を使う', () => {
  const { rules: r } = rules([
    [true, '部分一致', '定例', '打ち合わせ'],
    [true, '部分一致', 'X社', '外出'],
  ]);
  assert.equal(g.applyRules('X社 定例', r, '予定あり'), '打ち合わせ');
  assert.equal(g.applyRules('X社 訪問', r, '予定あり'), '外出');
});

test('どれにも当たらなければ既定タイトル', () => {
  const { rules: r } = rules([[true, '完全一致', 'ランチ', '休憩']]);
  assert.equal(g.applyRules('ランチ会', r, '予定あり'), '予定あり');
  assert.equal(g.applyRules('ランチ', r, '予定あり'), '休憩');
});

test('無効な行と空行は使わない', () => {
  const { rules: r, errors } = rules([
    [false, '部分一致', '定例', '打ち合わせ'],
    [false, '', '', ''],
    ['', '', '', ''],
  ]);
  assert.equal(r.length, 0);
  assert.equal(errors.length, 0);
});

test('#SKIP は前後の空白を除いて判定する', () => {
  const { rules: r } = rules([[true, '部分一致', '私用', ' #SKIP ']]);
  assert.equal(g.applyRules('私用 歯医者', r, '予定あり'), g.SKIP);
});

test('正規表現は $1 と $& を展開する', () => {
  const { rules: r } = rules([[true, '正規表現', '^【(.+?)】', '$1 対応']]);
  assert.equal(g.applyRules('【A社】定例', r, '予定あり'), 'A社 対応');
  const { rules: r2 } = rules([[true, '正規表現', '\\d+', '[$&] $$ $9']]);
  assert.equal(g.applyRules('会議 123', r2, '予定あり'), '[123] $ ');
});

test('先読みを使う正規表現でも正しく置換する', () => {
  const { rules: r } = rules([[true, '正規表現', 'X(?=社)', '取引先']]);
  assert.equal(g.applyRules('X社 定例', r, '予定あり'), '取引先');
});

test('同じ規則を続けて使っても結果が変わらない', () => {
  const { rules: r } = rules([[true, '正規表現', 'mtg', '会議']]);
  for (let i = 0; i < 3; i++) assert.equal(g.applyRules('MTG', r, '予定あり'), '会議');
});

test('既定では大文字小文字・全角半角を区別しない', () => {
  const { rules: r } = rules([[true, '部分一致', 'mtg', '会議']]);
  assert.equal(g.applyRules('週次ＭＴＧ', r, '予定あり'), '会議');
});

test('区別する設定なら書いたとおりに照合する', () => {
  const { rules: r } = rules([
    [true, '部分一致', 'mtg', '会議'],
    [true, '正規表現', '^MTG$', '大文字'],
  ], true);
  assert.equal(g.applyRules('MTG', r, '予定あり'), '大文字');
  assert.equal(g.applyRules('週次ＭＴＧ', r, '予定あり'), '予定あり');
});

test('不正な行はエラーにして除く', () => {
  const { rules: r, errors } = rules([
    [true, '正規表現', '(', 'x'],
    [true, '部分一致', '定例', ''],
    [true, '前方一致', '定例', 'x'],
    [true, '部分一致', '', 'x'],
    ['TRUE', '部分一致', 'ok', 'OK'],
  ]);
  assert.equal(r.length, 1);
  assert.equal(errors.length, 4);
  assert.match(errors[0], /^2 行目: 正規表現が不正/);
  assert.match(errors[1], /^3 行目: 変換後タイトルが空/);
});

test('#SKIP の正規表現は長いタイトルでも当たる', () => {
  const { rules: r } = rules([[true, '正規表現', '私用$', '#SKIP']]);
  assert.equal(g.applyRules('x'.repeat(2000) + '私用', r, '予定あり'), g.SKIP);
});

test('量指定子を入れ子にした正規表現は不正な行として除く', () => {
  const { rules: r, errors } = rules([
    [true, '正規表現', '^(a+)+$', 'x'],
    [true, '正規表現', '(\w*)*', 'x'],
    [true, '正規表現', '(ab|cd+){2,}', 'x'],
    [true, '正規表現', '^【(.+?)】', '$1'],
  ]);
  assert.equal(r.length, 1);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /量指定子の入れ子/);
});

const palette = (rows) => g.parseColors(rows).palette;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('色: 「色」シートを名前から hex への対応にする', () => {
  const { palette: p, errors } = g.parseColors([
    ['仕事', '#039BE5'],
    ['', '#d50000'],
    ['外出', 'red'],
    ['仕事', '#000000'],
    [' 私用 ', ' #33b679 '],
  ]);
  assert.deepEqual(plain([...p]), [['仕事', '#039be5'], ['私用', '#33b679']]);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /4 行目: hex は #RRGGBB/);
  assert.match(errors[1], /5 行目: 名前「仕事」が重複/);
});

test('色: 規則の色は「色」シートの名前で選び、ない名前は不正な行', () => {
  const p = palette([['仕事', '#039be5']]);
  const { rules: r, errors } = g.parseRules([
    [true, '部分一致', '定例', '打ち合わせ', '仕事'],
    [true, '部分一致', '外出', '外出', ''],
    [true, '部分一致', '私用', '私用', '赤'],
  ], false, p);
  assert.deepEqual(plain(r.map((x) => x.color)), ['#039be5', null]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /4 行目: 色「赤」が「色」シートにありません/);
});

test('色: hex を B のラベル ID に変え、B にない色はエラー', () => {
  const p = palette([['仕事', '#039be5'], ['特別', '#123456']]);
  const { rules: r } = g.parseRules([
    [true, '部分一致', '定例', '打ち合わせ', '仕事'],
    [true, '部分一致', '外出', '外出', ''],
    [true, '部分一致', '式典', '式典', '特別'],
  ], false, p);
  const labels = [{ id: 'L-blue', backgroundColor: '#039BE5' }, { id: 'L-red', backgroundColor: '#d50000' }];
  const { defaultLabel, errors } = g.assignLabels(r, '#d50000', labels);
  assert.deepEqual(plain(r.map((x) => x.label)), ['L-blue', null, null]);
  assert.equal(defaultLabel, 'L-red');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /タイトル規則 4 行目: B に #123456 の色がありません/);
  assert.match(g.assignLabels([], '#abcdef', labels).errors[0], /既定の色/);
});

test('色: 規則のラベルを使い、空なら既定のラベル、規則に当たらなければ既定のラベル', () => {
  const p = palette([['仕事', '#039be5']]);
  const { rules: r } = g.parseRules([
    [true, '部分一致', '定例', '打ち合わせ', '仕事'],
    [true, '部分一致', '外出', '外出', ''],
    [true, '部分一致', '私用', '#SKIP', '仕事'],
  ], false, p);
  g.assignLabels(r, null, [{ id: 'L-blue', backgroundColor: '#039be5' }]);
  const dflt = { title: '予定あり', label: 'L-def' };
  assert.deepEqual({ ...g.resolveRule('週次定例', r, dflt) }, { title: '打ち合わせ', label: 'L-blue' });
  assert.deepEqual({ ...g.resolveRule('外出', r, dflt) }, { title: '外出', label: 'L-def' });
  assert.deepEqual({ ...g.resolveRule('その他', r, dflt) }, { title: '予定あり', label: 'L-def' });
  assert.deepEqual({ ...g.resolveRule('私用', r, dflt) }, { title: '#SKIP', label: null });
});

test('色: 初期の 24 色は hex の形が正しく、重複しない', () => {
  const hexes = g.DEFAULT_COLORS.map(([, h]) => h);
  assert.equal(hexes.length, 24);
  assert.ok(hexes.every((h) => /^#[0-9a-f]{6}$/.test(h)));
  assert.equal(new Set(hexes).size, 24);
  assert.equal(g.parseColors(g.DEFAULT_COLORS).palette.size, 11);
});
