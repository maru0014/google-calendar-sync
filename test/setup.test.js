const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const g = load(['Setup.js']);

/** ScriptApp の代わり。failOn に挙げたハンドラの create() で失敗する。 */
function fakeApp(existing, failOn = []) {
  let seq = 0;
  const triggers = existing.map((h) => ({ id: `old-${h}`, handler: h }));
  const builder = (h) => {
    const chain = new Proxy({}, {
      get: (_, key) => (key === 'create'
        ? () => {
          if (failOn.includes(h)) throw new Error(`create ${h} failed`);
          const t = { id: `new-${h}-${seq += 1}`, handler: h };
          triggers.push(t);
          return wrap(t);
        }
        : () => chain),
    });
    return chain;
  };
  const wrap = (t) => ({ t, getHandlerFunction: () => t.handler });
  return {
    triggers,
    getProjectTriggers: () => triggers.map(wrap),
    newTrigger: builder,
    deleteTrigger: (w) => triggers.splice(triggers.indexOf(w.t), 1),
  };
}

const specs = {
  onCalendarUpdated: (t) => t.forUserCalendar('a').onEventUpdated().create(),
  dailySync: (t) => t.timeBased().atHour(4).everyDays(1).create(),
};
const ids = (app) => app.triggers.map((t) => t.id).sort();

test('新しいトリガーを作ってから古いものを消す。ほかのハンドラには触らない', () => {
  const app = fakeApp(['onCalendarUpdated', 'dailySync', 'resyncOnce', 'other']);
  g.replaceTriggers_(app, specs);
  assert.deepEqual(ids(app), ['new-dailySync-2', 'new-onCalendarUpdated-1', 'old-other', 'old-resyncOnce']);
});

test('作る途中で失敗したら、作りかけを消して前のトリガーを残す', () => {
  const app = fakeApp(['onCalendarUpdated', 'dailySync'], ['dailySync']);
  assert.throws(() => g.replaceTriggers_(app, specs), /create dailySync failed/);
  assert.deepEqual(ids(app), ['old-dailySync', 'old-onCalendarUpdated']);
});

test('トリガーがまだない状態からでも作れる', () => {
  const app = fakeApp([]);
  g.replaceTriggers_(app, specs);
  assert.deepEqual(ids(app), ['new-dailySync-2', 'new-onCalendarUpdated-1']);
});
