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

test('色: 規則の色を使い、空なら既定の色、規則に当たらなければ既定の色', () => {
  const { rules: r, errors } = rules([
    [true, '部分一致', '定例', '打ち合わせ', 'ピーコック'],
    [true, '部分一致', '外出', '外出', ''],
  ]);
  assert.equal(errors.length, 0);
  const dflt = { title: '予定あり', colorId: '8' };
  assert.deepEqual({ ...g.resolveRule('週次定例', r, dflt) }, { title: '打ち合わせ', colorId: '7' });
  assert.deepEqual({ ...g.resolveRule('外出', r, dflt) }, { title: '外出', colorId: '8' });
  assert.deepEqual({ ...g.resolveRule('その他', r, dflt) }, { title: '予定あり', colorId: '8' });
  assert.deepEqual({ ...g.resolveRule('その他', r, { title: '予定あり', colorId: null }) }, { title: '予定あり', colorId: null });
});

test('色: 知らない色の名前は不正な行', () => {
  const { rules: r, errors } = rules([[true, '部分一致', '定例', '打ち合わせ', '赤']]);
  assert.equal(r.length, 0);
  assert.match(errors[0], /色の名前が不正/);
});

test('色: colorIdOf は 11 色すべてを 1〜11 に変える', () => {
  const ids = g.EVENT_COLORS.map((c) => g.colorIdOf(c.name));
  assert.deepEqual([...ids], ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
  assert.equal(g.colorIdOf(''), null);
  assert.equal(g.colorIdOf(undefined), null);
  assert.equal(g.colorIdOf('赤'), undefined);
});
