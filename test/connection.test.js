const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const g = load(['Connection.js']);
const plain = (x) => JSON.parse(JSON.stringify(x));

test('validateConnectionInput: 前後の空白を除き、DRY_RUN を真偽値にする', () => {
  const v = g.validateConnectionInput({ sourceId: ' me@example.com ', targetId: 'abc@group.calendar.google.com', dryRun: true });
  assert.deepEqual(plain(v), {
    values: { sourceId: 'me@example.com', targetId: 'abc@group.calendar.google.com', dryRun: true },
    errors: [],
  });
});

test('validateConnectionInput: 空・同じ ID・空白を含む ID はエラー', () => {
  assert.equal(g.validateConnectionInput({}).errors.length, 2);
  assert.match(g.validateConnectionInput({ sourceId: 'x', targetId: 'x' }).errors[0], /同じカレンダー/);
  assert.match(g.validateConnectionInput({ sourceId: 'a b', targetId: 'y' }).errors[0], /形式/);
  assert.equal(g.validateConnectionInput({ sourceId: 'a', targetId: 'b', dryRun: false }).values.dryRun, false);
});

test('hasAccess: A は詳細を読める権限、B は変更できる権限が必要', () => {
  for (const r of ['owner', 'writer', 'reader']) assert.equal(g.hasAccess(r, 'read'), true, r);
  assert.equal(g.hasAccess('freeBusyReader', 'read'), false);
  assert.equal(g.hasAccess('owner', 'write'), true);
  assert.equal(g.hasAccess('writer', 'write'), true);
  assert.equal(g.hasAccess('reader', 'write'), false);
  assert.equal(g.hasAccess(undefined, 'write'), false);
});
