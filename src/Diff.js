/**
 * A の予定一覧と B の目印付き予定一覧を突き合わせ、B に対する操作を決める。
 * GAS とテスト（node の vm）の両方で読み込むため、GAS 固有の API は使わない。
 */

var SKIP_TYPES = ['workingLocation', 'birthday', 'fromGmail'];

/**
 * @param {Array<Object>} srcEvents A の予定（singleEvents=true で展開済み）
 * @param {Array<Object>} dstEvents B の予定（syncOwner の目印付きだけ）
 * @param {Array<Object>} rules parseRules() の結果
 * @param {Object} cfg loadConfig_() の結果
 * @return {{insert: Array<Object>, update: Array<{id: string, body: Object}>, remove: Array<string>}}
 */
function diff(srcEvents, dstEvents, rules, cfg) {
  var want = new Map(); // A の eventId -> B の本文
  srcEvents.forEach(function (e) {
    if (!shouldCopy(e, cfg)) return;
    var title = applyRules(e.summary || '', rules, cfg.defaultTitle);
    if (title === SKIP) return;
    want.set(e.id, toTarget(e, title, cfg.owner));
  });

  var ops = { insert: [], update: [], remove: [] };
  var seen = new Set();
  dstEvents.forEach(function (d) {
    var priv = (d.extendedProperties && d.extendedProperties.private) || {};
    var src = priv.syncSrc;
    var w = src ? want.get(src) : undefined;
    if (!w || seen.has(src)) { ops.remove.push(d.id); return; } // 対応なし・重複
    seen.add(src);
    if (!same(d, w)) ops.update.push({ id: d.id, body: w });
  });
  want.forEach(function (w, src) {
    if (!seen.has(src)) ops.insert.push(w);
  });

  // 余った削除と作成は組にして update にする（繰り返し予定の ID 変化で API 回数を減らす）
  while (ops.remove.length && ops.insert.length) {
    ops.update.push({ id: ops.remove.pop(), body: ops.insert.pop() });
  }
  return ops;
}

function shouldCopy(e, cfg) {
  if (e.status === 'cancelled') return false;
  // 「予定なし」の除外は時刻つきの予定だけ。画面で作る終日予定は既定で transparent のため
  if (e.start && e.start.dateTime && e.transparency === 'transparent') return false;
  if (SKIP_TYPES.indexOf(e.eventType) >= 0) return false;
  if (!cfg.copyOof && e.eventType === 'outOfOffice') return false;
  if (!cfg.copyFocus && e.eventType === 'focusTime') return false;
  var me = (e.attendees || []).filter(function (a) { return a.self; })[0];
  if (me && me.responseStatus === 'declined') return false;
  if (me && !cfg.copyTentative && me.responseStatus !== 'accepted') return false;
  return true; // 参加者なし・自分が主催の予定は転記する
}

function toTarget(e, title, owner) {
  return {
    summary: title,
    start: timeOf_(e.start),
    end: timeOf_(e.end),
    transparency: 'opaque',
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { syncSrc: e.id, syncOwner: owner } },
  }; // description・location・attendees・conferenceData・attachments は送らない
}

/** 終日は {date}、時刻つきは {dateTime, timeZone} だけを写す。終日の end は翌日（排他的）のまま。 */
function timeOf_(t) {
  if (t.date) return { date: t.date };
  var out = { dateTime: t.dateTime };
  if (t.timeZone) out.timeZone = t.timeZone;
  return out;
}

function timeKey_(t) {
  return t.date ? 'D' + t.date : 'T' + Date.parse(t.dateTime);
}

/** タイトル・開始・終了だけを比べる。時刻は絶対時刻で比べ、表記の違い（+09:00 と Z）を無視する。 */
function same(d, w) {
  return (d.summary || '') === w.summary
    && timeKey_(d.start) === timeKey_(w.start)
    && timeKey_(d.end) === timeKey_(w.end);
}
