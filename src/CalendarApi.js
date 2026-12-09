/**
 * 高度なサービス Calendar API v3 の呼び出し。
 */

var RETRYABLE = /rate limit exceeded|user rate limit|backend error|internal error|service unavailable|\b50[0234]\b/i;

/** 同期範囲：今日 0 時（スクリプトの TZ）から cfg.days 日後まで。 */
function window_(cfg) {
  var tz = Session.getScriptTimeZone();
  var today = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'00:00:00XXX");
  var start = new Date(today);
  var end = new Date(start.getTime() + cfg.days * 24 * 3600 * 1000);
  return { timeMin: start.toISOString(), timeMax: end.toISOString() };
}

/** A の予定。繰り返し予定は範囲内の各回に展開する。 */
function listSource_(cfg, win) {
  return listAll_(cfg.sourceId, {
    timeMin: win.timeMin,
    timeMax: win.timeMax,
    singleEvents: true,
    showDeleted: false,
  });
}

/** B の予定のうち、この同期の目印が付いたものだけ。手で入れた予定は一覧に入らない。 */
function listTarget_(cfg, win) {
  return listAll_(cfg.targetId, {
    timeMin: win.timeMin,
    timeMax: win.timeMax,
    privateExtendedProperty: 'syncOwner=' + cfg.owner,
    showDeleted: false,
  });
}

function listAll_(calendarId, args) {
  var items = [];
  var pageToken;
  var tz = Session.getScriptTimeZone();
  do {
    var res = withRetry_(function () {
      return Calendar.Events.list(calendarId,
        Object.assign({}, args, { pageToken: pageToken, timeZone: tz, maxResults: 2500 }));
    });
    Array.prototype.push.apply(items, res.items || []);
    pageToken = res.nextPageToken;
  } while (pageToken); // 件数ではなく nextPageToken の有無で続ける
  return items;
}

/** 削除 → 更新 → 作成の順に B へ書く。時間切れなら残りを次の照合に回す。 */
function applyOps_(cfg, ops) {
  var B = cfg.targetId;
  var opt = { sendUpdates: 'none' };
  var n = { insert: 0, update: 0, remove: 0 };
  var i;
  for (i = 0; i < ops.remove.length; i++) {
    if (timeUp_()) return { n: n, done: false };
    var id = ops.remove[i];
    try {
      withRetry_(function () { Calendar.Events.remove(B, id, opt); });
    } catch (err) {
      if (!isGone_(err)) throw err; // 410・404 は消えているので成功扱い
    }
    n.remove++;
  }
  for (i = 0; i < ops.update.length; i++) {
    if (timeUp_()) return { n: n, done: false };
    var u = ops.update[i];
    withRetry_(function () { Calendar.Events.update(u.body, B, u.id, opt); });
    n.update++;
  }
  for (i = 0; i < ops.insert.length; i++) {
    if (timeUp_()) return { n: n, done: false };
    var w = ops.insert[i];
    withRetry_(function () { Calendar.Events.insert(w, B, opt); });
    n.insert++;
  }
  return { n: n, done: true };
}

/**
 * 予定がすでに消えている（404・410）ことを示すエラーかどうか。
 * HTTP ステータスが取れればそれだけで判定する。取れないときは、Calendar API が返す
 * 決まった文面（"Resource has been deleted" と "Not Found"）がエラーの末尾にある場合に限る。
 */
function isGone_(err) {
  var code = err && err.details && err.details.code;
  if (typeof code === 'number') return code === 404 || code === 410;
  var msg = String((err && err.message) || err).trim();
  return /failed with error: (Resource has been deleted|Not Found)$/i.test(msg);
}

/** 一時的な失敗だけを指数バックオフで再試行する。quotaExceeded（1 日の上限）は再試行しない。 */
function withRetry_(fn) {
  for (var i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      if (!RETRYABLE.test(String(err)) || i >= 4) throw err;
      Utilities.sleep(Math.min(1000 * Math.pow(2, i), 16000) + Math.floor(Math.random() * 500));
    }
  }
}
