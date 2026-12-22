/**
 * 高度なサービス Calendar API v3 の呼び出し。
 */

const RETRYABLE = /rate limit exceeded|user rate limit|backend error|internal error|service unavailable|\b50[0234]\b/i;

/** 同期範囲：今日 0 時（スクリプトの TZ）の cfg.pastDays 日前から cfg.days 日後まで。 */
function window_(cfg) {
  const tz = Session.getScriptTimeZone();
  const today = new Date(Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'00:00:00XXX"));
  return windowFrom_(today, cfg.pastDays, cfg.days);
}

/**
 * @param {Date} today 今日 0 時
 * @param {number} pastDays 何日前から
 * @param {number} days 何日後まで
 * @return {{timeMin: string, timeMax: string}}
 */
function windowFrom_(today, pastDays, days) {
  const DAY = 24 * 3600 * 1000;
  return {
    timeMin: new Date(today.getTime() - pastDays * DAY).toISOString(),
    timeMax: new Date(today.getTime() + days * DAY).toISOString(),
  };
}

/** A の予定。繰り返し予定は範囲内の各回に展開する。 */
function listSource_(cfg, { timeMin, timeMax }) {
  return listAll_(cfg.sourceId, { timeMin, timeMax, singleEvents: true, showDeleted: false });
}

/** B の予定のうち、この同期の目印が付いたものだけ。手で入れた予定は一覧に入らない。 */
function listTarget_(cfg, { timeMin, timeMax }) {
  return listAll_(cfg.targetId, {
    timeMin,
    timeMax,
    privateExtendedProperty: `syncOwner=${cfg.owner}`,
    showDeleted: false,
    eventLabelVersion: 1,
  });
}

/** カレンダーに定義された予定の色（ラベル）。予定を変更できる権限（writer）でも読める。 */
function listLabels_(calendarId) {
  return withRetry_(() => Calendar.Calendars.get(calendarId).labelProperties?.eventLabels || []);
}

function listAll_(calendarId, args) {
  const items = [];
  const timeZone = Session.getScriptTimeZone();
  let pageToken;
  do {
    const res = withRetry_(() =>
      Calendar.Events.list(calendarId, { ...args, pageToken, timeZone, maxResults: 2500 }));
    items.push(...(res.items || []));
    pageToken = res.nextPageToken;
  } while (pageToken); // 件数ではなく nextPageToken の有無で続ける
  return items;
}

/** 削除 → 更新 → 作成の順に B へ書く。時間切れなら残りを次の照合に回す。 */
function applyOps_(cfg, ops) {
  const B = cfg.targetId;
  const opt = { sendUpdates: 'none' };
  // eventLabelVersion=1 を付けないと eventLabelId（予定の色）を書けない。付けると colorId は無視される
  const writeOpt = { sendUpdates: 'none', eventLabelVersion: 1 };
  const n = { insert: 0, update: 0, remove: 0 };
  for (const id of ops.remove) {
    if (timeUp_()) return { n, done: false };
    try {
      withRetry_(() => Calendar.Events.remove(B, id, opt));
    } catch (err) {
      if (!isGone_(err)) throw err; // 410・404 は消えているので成功扱い
    }
    n.remove++;
  }
  for (const { id, body } of ops.update) {
    if (timeUp_()) return { n, done: false };
    withRetry_(() => Calendar.Events.update(body, B, id, writeOpt));
    n.update++;
  }
  for (const body of ops.insert) {
    if (timeUp_()) return { n, done: false };
    withRetry_(() => Calendar.Events.insert(body, B, writeOpt));
    n.insert++;
  }
  return { n, done: true };
}

/**
 * 予定がすでに消えている（404・410）ことを示すエラーかどうか。
 * HTTP ステータスが取れればそれだけで判定する。取れないときは、Calendar API が返す
 * 決まった文面（"Resource has been deleted" と "Not Found"）がエラーの末尾にある場合に限る。
 */
function isGone_(err) {
  const code = err?.details?.code;
  if (typeof code === 'number') return code === 404 || code === 410;
  const msg = String(err?.message || err).trim();
  return /failed with error: (Resource has been deleted|Not Found)$/i.test(msg);
}

/** 一時的な失敗だけを指数バックオフで再試行する。quotaExceeded（1 日の上限）は再試行しない。 */
function withRetry_(fn) {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      if (!RETRYABLE.test(String(err)) || i >= 4) throw err;
      Utilities.sleep(Math.min(1000 * 2 ** i, 16000) + Math.floor(Math.random() * 500));
    }
  }
}
