const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const g = load(['CalendarApi.js']);

test('isGone_: HTTP ステータスがあればそれで判定する', () => {
  assert.equal(g.isGone_({ details: { code: 404 } }), true);
  assert.equal(g.isGone_({ details: { code: 410 } }), true);
  assert.equal(g.isGone_({ details: { code: 403 }, message: 'API call to calendar.events.delete failed with error: Not Found' }), false);
});

test('isGone_: ステータスがなければ決まった文面だけを認める', () => {
  const e = (m) => new Error(m);
  assert.equal(g.isGone_(e('API call to calendar.events.delete failed with error: Resource has been deleted')), true);
  assert.equal(g.isGone_(e('API call to calendar.events.delete failed with error: Not Found')), true);
  assert.equal(g.isGone_(e('API call to calendar.events.delete failed with error: Calendar not found in some context')), false);
  assert.equal(g.isGone_(e('Forbidden: the event was deleted by someone')), false);
  assert.equal(g.isGone_(e('Rate Limit Exceeded')), false);
});
