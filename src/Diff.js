/**
 * A の予定一覧と B の目印付き予定一覧を突き合わせ、B に対する操作を決める。
 * GAS とテスト（node の vm）の両方で読み込むため、GAS 固有の API は使わない。
 */

const SKIP_TYPES = ['workingLocation', 'birthday', 'fromGmail'];

/**
 * @param {Array<Object>} srcEvents A の予定（singleEvents=true で展開済み）
 * @param {Array<Object>} dstEvents B の予定（syncOwner の目印付きだけ）
 * @param {Array<Object>} rules parseRules() の結果
 * @param {Object} cfg loadConfig_() の結果に、既定の色のラベル ID（defaultLabel）を足したもの
 * @return {{insert: Array<Object>, update: Array<{id: string, body: Object}>, remove: Array<string>}}
 */
function diff(srcEvents, dstEvents, rules, cfg) {
  const dflt = { title: cfg.defaultTitle, label: cfg.defaultLabel || null };
  const want = new Map(); // A の eventId -> B の本文
  for (const e of srcEvents) {
    if (!shouldCopy(e, cfg)) continue;
    const { title, label } = resolveRule(e.summary || '', rules, dflt);
    if (title === SKIP) continue;
    want.set(e.id, toTarget(e, title, cfg.owner, label));
  }

  const ops = { insert: [], update: [], remove: [] };
  const seen = new Set();
  for (const d of dstEvents) {
    const src = d.extendedProperties?.private?.syncSrc;
    const w = src ? want.get(src) : undefined;
    if (!w || seen.has(src)) { ops.remove.push(d.id); continue; } // 対応なし・重複
    seen.add(src);
    if (!same(d, w)) ops.update.push({ id: d.id, body: w });
  }
  for (const [src, w] of want) {
    if (!seen.has(src)) ops.insert.push(w);
  }

  // 余った削除と作成は組にして update にする（繰り返し予定の ID 変化で API 回数を減らす）
  while (ops.remove.length && ops.insert.length) {
    ops.update.push({ id: ops.remove.pop(), body: ops.insert.pop() });
  }
  return ops;
}

function shouldCopy(e, cfg) {
  if (e.status === 'cancelled') return false;
  // 「予定なし」の除外は時刻つきの予定だけ。画面で作る終日予定は既定で transparent のため
  if (e.start?.dateTime && e.transparency === 'transparent') return false;
  if (SKIP_TYPES.includes(e.eventType)) return false;
  if (!cfg.copyOof && e.eventType === 'outOfOffice') return false;
  if (!cfg.copyFocus && e.eventType === 'focusTime') return false;
  const me = (e.attendees || []).find((a) => a.self);
  if (me && me.responseStatus === 'declined') return false;
  if (me && !cfg.copyTentative && me.responseStatus !== 'accepted') return false;
  return true; // 参加者なし・自分が主催の予定は転記する
}

function toTarget(e, title, owner, label) {
  // description・location・attendees・conferenceData・attachments は送らない
  return {
    summary: title,
    start: timeOf_(e.start),
    end: timeOf_(e.end),
    transparency: 'opaque',
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { syncSrc: e.id, syncOwner: owner } },
    // 予定の色は B のラベルで付ける。付けないとカレンダーの色。update は全体を置き換えるので外れる
    ...(label ? { eventLabelId: label } : {}),
  };
}

/** 終日は {date}、時刻つきは {dateTime, timeZone} だけを写す。終日の end は翌日（排他的）のまま。 */
function timeOf_(t) {
  if (t.date) return { date: t.date };
  return t.timeZone ? { dateTime: t.dateTime, timeZone: t.timeZone } : { dateTime: t.dateTime };
}

function timeKey_(t) {
  return t.date ? `D${t.date}` : `T${Date.parse(t.dateTime)}`;
}

/** タイトル・色（ラベル）・開始・終了だけを比べる。時刻は絶対時刻で比べ、表記の違い（+09:00 と Z）を無視する。 */
function same(d, w) {
  return (d.summary || '') === w.summary
    && (d.eventLabelId || '') === (w.eventLabelId || '')
    && timeKey_(d.start) === timeKey_(w.start)
    && timeKey_(d.end) === timeKey_(w.end);
}
