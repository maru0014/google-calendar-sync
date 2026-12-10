const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const g = load(['Rules.js', 'Diff.js']);

const cfg = {
  owner: 'gcal-sync-a2b',
  defaultTitle: '予定あり',
  copyOof: true,
  copyFocus: true,
  copyTentative: true,
};
const noRules = [];

function src(id, extra = {}) {
  return {
    id,
    summary: '秘密の会議',
    description: '議題',
    location: '会議室3',
    start: { dateTime: '2026-12-10T10:00:00+09:00', timeZone: 'Asia/Tokyo' },
    end: { dateTime: '2026-12-10T11:00:00+09:00', timeZone: 'Asia/Tokyo' },
    ...extra,
  };
}

function dst(id, srcId, extra = {}) {
  return {
    id,
    summary: '予定あり',
    start: { dateTime: '2026-12-10T10:00:00+09:00' },
    end: { dateTime: '2026-12-10T11:00:00+09:00' },
    extendedProperties: { private: { syncSrc: srcId, syncOwner: 'gcal-sync-a2b' } },
    ...extra,
  };
}

const plain = (x) => JSON.parse(JSON.stringify(x));

test('新しい予定は詳細を落として作る', () => {
  const ops = plain(g.diff([src('a1')], [], noRules, cfg));
  assert.equal(ops.insert.length, 1);
  assert.deepEqual(ops.insert[0], {
    summary: '予定あり',
    start: { dateTime: '2026-12-10T10:00:00+09:00', timeZone: 'Asia/Tokyo' },
    end: { dateTime: '2026-12-10T11:00:00+09:00', timeZone: 'Asia/Tokyo' },
    transparency: 'opaque',
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { syncSrc: 'a1', syncOwner: 'gcal-sync-a2b' } },
  });
});

test('同じ内容なら何もしない（時刻の表記違いは同じとみなす）', () => {
  const b = dst('b1', 'a1', {
    start: { dateTime: '2026-12-10T01:00:00Z' },
    end: { dateTime: '2026-12-10T02:00:00Z' },
  });
  const ops = g.diff([src('a1')], [b], noRules, cfg);
  assert.deepEqual(plain(ops), { insert: [], update: [], remove: [] });
});

test('A の時刻が変われば update する', () => {
  const a = src('a1', { start: { dateTime: '2026-12-10T14:00:00+09:00' } });
  const ops = g.diff([a], [dst('b1', 'a1')], noRules, cfg);
  assert.equal(ops.update.length, 1);
  assert.equal(ops.update[0].id, 'b1');
});

test('B を手で直したタイトルは A の規則どおりに戻す', () => {
  const ops = g.diff([src('a1')], [dst('b1', 'a1', { summary: '手で変えた' })], noRules, cfg);
  assert.equal(ops.update.length, 1);
  assert.equal(ops.update[0].body.summary, '予定あり');
});

test('A で消えた予定は B から消す', () => {
  const ops = g.diff([], [dst('b1', 'a1')], noRules, cfg);
  assert.deepEqual(plain(ops.remove), ['b1']);
});

test('重複した B の予定は 1 件を残して消す', () => {
  const ops = g.diff([src('a1')], [dst('b1', 'a1'), dst('b2', 'a1')], noRules, cfg);
  assert.deepEqual(plain(ops), { insert: [], update: [], remove: ['b2'] });
});

test('syncSrc のない目印付き予定（書き込み確認の残り）は消す', () => {
  const b = dst('b9', undefined);
  delete b.extendedProperties.private.syncSrc;
  const ops = g.diff([], [b], noRules, cfg);
  assert.deepEqual(plain(ops.remove), ['b9']);
});

test('余った削除と作成は組にして update にする（繰り返し予定の ID 変化）', () => {
  const ops = g.diff([src('new_1'), src('new_2')], [dst('b1', 'old_1'), dst('b2', 'old_2')], noRules, cfg);
  assert.equal(ops.insert.length, 0);
  assert.equal(ops.remove.length, 0);
  assert.equal(ops.update.length, 2);
  const srcIds = plain(ops.update).map((u) => u.body.extendedProperties.private.syncSrc).sort();
  assert.deepEqual(srcIds, ['new_1', 'new_2']);
});

test('#SKIP に当たった予定は作らず、既存なら消す', () => {
  const { rules } = g.parseRules([[true, '部分一致', '秘密', '#SKIP']], false);
  assert.deepEqual(plain(g.diff([src('a1')], [], rules, cfg)), { insert: [], update: [], remove: [] });
  assert.deepEqual(plain(g.diff([src('a1')], [dst('b1', 'a1')], rules, cfg).remove), ['b1']);
});

test('規則でタイトルを変換する', () => {
  const { rules } = g.parseRules([[true, '部分一致', '会議', '打ち合わせ']], false);
  const ops = g.diff([src('a1')], [], rules, cfg);
  assert.equal(ops.insert[0].summary, '打ち合わせ');
});

test('終日予定は date をそのまま写す（transparent でも転記する）', () => {
  const a = src('a1', { start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, transparency: 'transparent' });
  const ops = plain(g.diff([a], [], noRules, cfg));
  assert.deepEqual(ops.insert[0].start, { date: '2026-12-10' });
  assert.deepEqual(ops.insert[0].end, { date: '2026-12-11' });
});

test('終日と時刻つきが入れ替わったら update する', () => {
  const a = src('a1', { start: { date: '2026-12-10' }, end: { date: '2026-12-11' } });
  assert.equal(g.diff([a], [dst('b1', 'a1')], noRules, cfg).update.length, 1);
});

test('shouldCopy: 転記しない予定', () => {
  const no = (extra) => assert.equal(g.shouldCopy(src('a', extra), cfg), false, JSON.stringify(extra));
  no({ status: 'cancelled' });
  no({ transparency: 'transparent' });
  no({ eventType: 'workingLocation' });
  no({ eventType: 'birthday' });
  no({ eventType: 'fromGmail' });
  no({ attendees: [{ email: 'me@example.com', self: true, responseStatus: 'declined' }] });
});

test('shouldCopy: 転記する予定', () => {
  const yes = (extra) => assert.equal(g.shouldCopy(src('a', extra), cfg), true, JSON.stringify(extra));
  yes({});
  yes({ eventType: 'outOfOffice' });
  yes({ eventType: 'focusTime' });
  yes({ attendees: [{ email: 'x@example.com', responseStatus: 'declined' }] }); // 自分ではない人の不参加
  yes({ attendees: [{ email: 'me@example.com', self: true, responseStatus: 'needsAction' }] });
  yes({ attendees: [{ email: 'me@example.com', self: true, responseStatus: 'tentative' }] });
  yes({ attendees: [{ email: 'me@example.com', self: true, organizer: true, responseStatus: 'accepted' }] });
});

test('shouldCopy: 設定で不在・サイレント・未回答を外せる', () => {
  const strict = { ...cfg, copyOof: false, copyFocus: false, copyTentative: false };
  assert.equal(g.shouldCopy(src('a', { eventType: 'outOfOffice' }), strict), false);
  assert.equal(g.shouldCopy(src('a', { eventType: 'focusTime' }), strict), false);
  assert.equal(g.shouldCopy(src('a', { attendees: [{ self: true, responseStatus: 'tentative' }] }), strict), false);
  assert.equal(g.shouldCopy(src('a', { attendees: [{ self: true, responseStatus: 'accepted' }] }), strict), true);
});

const labeledRules = () => {
  const { palette } = g.parseColors([['重要', '#d50000']]);
  const { rules } = g.parseRules([[true, '部分一致', '会議', '打ち合わせ', '重要']], false, palette);
  g.assignLabels(rules, null, [{ id: 'L-red', backgroundColor: '#d50000' }]);
  return rules;
};

test('色: 規則の色を B のラベルとして付け、ラベルが変われば update する', () => {
  const rules = labeledRules();
  const ins = g.diff([src('a1')], [], rules, cfg).insert[0];
  assert.equal(ins.eventLabelId, 'L-red');
  assert.equal('colorId' in ins, false);
  const ops = g.diff([src('a1')], [dst('b1', 'a1', { summary: '打ち合わせ', eventLabelId: 'L-blue', colorId: '9' })], rules, cfg);
  assert.equal(ops.update.length, 1);
  assert.equal(ops.update[0].body.eventLabelId, 'L-red');
  const same = dst('b1', 'a1', { summary: '打ち合わせ', eventLabelId: 'L-red', colorId: '11' });
  assert.equal(g.diff([src('a1')], [same], rules, cfg).update.length, 0);
});

test('色: 色を指定しない予定にはラベルを付けず、B にラベルがあれば外す', () => {
  const ins = g.diff([src('a1')], [], noRules, cfg).insert[0];
  assert.equal('eventLabelId' in ins, false);
  const ops = g.diff([src('a1')], [dst('b1', 'a1', { eventLabelId: 'L-x' })], noRules, cfg);
  assert.equal(ops.update.length, 1);
  assert.equal('eventLabelId' in ops.update[0].body, false);
});

test('色: 既定のラベルは規則に当たらない予定に付く', () => {
  const ins = g.diff([src('a1')], [], noRules, { ...cfg, defaultLabel: 'L-def' }).insert[0];
  assert.equal(ins.eventLabelId, 'L-def');
});
