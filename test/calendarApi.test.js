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

test('windowFrom_: 今日 0 時の pastDays 日前から days 日後まで', () => {
  const today = new Date('2026-12-11T00:00:00+09:00');
  assert.deepEqual({ ...g.windowFrom_(today, 30, 90) }, {
    timeMin: '2026-11-10T15:00:00.000Z',
    timeMax: '2027-03-10T15:00:00.000Z',
  });
});

test('windowFrom_: pastDays が 0 なら今日 0 時から', () => {
  const today = new Date('2026-12-11T00:00:00+09:00');
  assert.equal(g.windowFrom_(today, 0, 90).timeMin, '2026-12-10T15:00:00.000Z');
});
