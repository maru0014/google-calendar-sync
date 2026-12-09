/**
 * 接続設定（スクリプト プロパティ）のフォームと、権限のチェック。
 * メニュー「同期 → 接続設定…」から開く。
 */

var ROLE_LABEL = {
  owner: 'オーナー',
  writer: '予定の変更',
  reader: 'すべての予定の詳細を表示',
  freeBusyReader: '予定の表示（時間枠のみ）',
};

/** メニュー「接続設定…」。 */
function showConnectionDialog() {
  var html = HtmlService.createHtmlOutputFromFile('ConnectionDialog')
    .setWidth(560)
    .setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, '接続設定');
}

/** フォームの初期値と、選べるカレンダーの一覧を返す（google.script.run から呼ぶ）。 */
function getConnectionForm() {
  var props = PropertiesService.getScriptProperties();
  var calendars = [];
  var pageToken;
  do {
    var res = Calendar.CalendarList.list({ maxResults: 250, pageToken: pageToken, showHidden: true });
    (res.items || []).forEach(function (c) {
      calendars.push({ id: c.id, summary: c.summaryOverride || c.summary || c.id, role: c.accessRole });
    });
    pageToken = res.nextPageToken;
  } while (pageToken);
  return {
    sourceId: props.getProperty('SOURCE_CALENDAR_ID') || '',
    targetId: props.getProperty('TARGET_CALENDAR_ID') || '',
    dryRun: props.getProperty('DRY_RUN') === null
      ? true // 初めて設定するときは DRY_RUN から始める
      : String(props.getProperty('DRY_RUN')).toLowerCase() === 'true',
    calendars: calendars,
    roleLabel: ROLE_LABEL,
    scriptTimeZone: Session.getScriptTimeZone(),
    user: Session.getEffectiveUser().getEmail(),
  };
}

/** 保存せずにチェックだけする（google.script.run から呼ぶ）。 */
function checkConnectionOnly(form) {
  var v = validateConnectionInput(form);
  if (v.errors.length) return { saved: false, errors: v.errors, results: [] };
  return { saved: false, errors: [], results: checkConnection_(withOwner_(v.values)) };
}

/** スクリプト プロパティに保存してからチェックする（google.script.run から呼ぶ）。 */
function saveConnection(form) {
  var v = validateConnectionInput(form);
  if (v.errors.length) return { saved: false, errors: v.errors, results: [] };
  PropertiesService.getScriptProperties().setProperties({
    SOURCE_CALENDAR_ID: v.values.sourceId,
    TARGET_CALENDAR_ID: v.values.targetId,
    DRY_RUN: v.values.dryRun ? 'true' : 'false',
  });
  return { saved: true, errors: [], results: checkConnection_(withOwner_(v.values)) };
}

function withOwner_(values) {
  return {
    sourceId: values.sourceId,
    targetId: values.targetId,
    dryRun: values.dryRun,
    owner: PropertiesService.getScriptProperties().getProperty('SYNC_OWNER') || DEFAULT_OWNER,
  };
}

/**
 * フォームの入力を検査する。GAS の API を使わないので node でテストできる。
 * @return {{values: {sourceId: string, targetId: string, dryRun: boolean}, errors: Array<string>}}
 */
function validateConnectionInput(form) {
  var f = form || {};
  var values = {
    sourceId: String(f.sourceId == null ? '' : f.sourceId).trim(),
    targetId: String(f.targetId == null ? '' : f.targetId).trim(),
    dryRun: f.dryRun === true || f.dryRun === 'true' || f.dryRun === 'on',
  };
  var errors = [];
  [['sourceId', 'A（同期元）'], ['targetId', 'B（同期先）']].forEach(function (k) {
    var s = values[k[0]];
    if (!s) errors.push(k[1] + 'のカレンダー ID を入力してください。');
    else if (/\s/.test(s) || s.length > 255) errors.push(k[1] + 'のカレンダー ID の形式が正しくありません。');
  });
  if (values.sourceId && values.sourceId === values.targetId) {
    errors.push('A と B に同じカレンダーは指定できません。');
  }
  return { values: values, errors: errors };
}

/** 権限が足りているか。need は 'read'（詳細を読める）か 'write'（予定を変更できる）。 */
function hasAccess(role, need) {
  if (need === 'write') return role === 'owner' || role === 'writer';
  return role === 'owner' || role === 'writer' || role === 'reader';
}

function roleLabel_(role) {
  return ROLE_LABEL[role] || role || '不明';
}

/**
 * 接続と権限を確かめる。各項目は {name, status: 'ok'|'ng'|'skip', message}。
 * @param {{sourceId: string, targetId: string, dryRun: boolean, owner: string}} c
 */
function checkConnection_(c) {
  var results = [];
  var add = function (name, status, message) { results.push({ name: name, status: status, message: message }); };
  var scriptTz = Session.getScriptTimeZone();

  var a = probeAccess_(c.sourceId);
  if (a.error) {
    add('A の読み取り', 'ng', 'A のカレンダーを開けません。ID が正しいか、このアカウントに共有されているかを確かめてください。（' + a.error + '）');
  } else if (!hasAccess(a.role, 'read')) {
    add('A の読み取り', 'ng', '「' + a.name + '」への権限が「' + roleLabel_(a.role) + '」です。予定のタイトルを読むには「すべての予定の詳細を表示」以上が必要です。');
  } else {
    add('A の読み取り', 'ok', '「' + a.name + '」を読めます（権限: ' + roleLabel_(a.role) + '）。');
  }

  var b = probeAccess_(c.targetId);
  var bWritable = false;
  if (b.error) {
    add('B の書き込み権限', 'ng', 'B のカレンダーを開けません。B のオーナーに、このアカウントへ「予定の変更」権限で共有してもらってください。（' + b.error + '）');
  } else if (!hasAccess(b.role, 'write')) {
    add('B の書き込み権限', 'ng', '「' + b.name + '」への権限が「' + roleLabel_(b.role) + '」です。B のオーナーに「予定の変更」権限へ上げてもらってください。');
  } else {
    bWritable = true;
    add('B の書き込み権限', 'ok', '「' + b.name + '」に書き込めます（権限: ' + roleLabel_(b.role) + '）。');
  }

  if (!a.error && !b.error) {
    if (a.tz === scriptTz && b.tz === scriptTz) {
      add('タイムゾーン', 'ok', 'A・B・スクリプトがすべて ' + scriptTz + ' です。');
    } else {
      add('タイムゾーン', 'ng', 'スクリプト=' + scriptTz + '、A=' + a.tz + '、B=' + b.tz + '。違うと範囲の端の終日予定で作成と削除がくり返されるため、同期は止まります。カレンダーの設定でタイムゾーンを合わせてください。');
    }
  } else {
    add('タイムゾーン', 'skip', 'A か B を開けないため確かめていません。');
  }

  if (!bWritable) {
    add('B への書き込みテスト', 'skip', 'B の書き込み権限がないため実行していません。');
  } else if (c.dryRun) {
    add('B への書き込みテスト', 'skip', 'DRY_RUN がオンのため、B には書き込みません。オフにして保存すると確かめます。');
  } else {
    try {
      probeWrite_(c);
      add('B への書き込みテスト', 'ok', 'テスト用の予定を作って消せました。');
    } catch (err) {
      add('B への書き込みテスト', 'ng', 'テスト用の予定を作れませんでした。（' + errorText_(err) + '）');
    }
  }
  return results;
}

/** events.list の応答から、このアカウントの権限・カレンダー名・TZ を得る。 */
function probeAccess_(calendarId) {
  try {
    var res = withRetry_(function () {
      return Calendar.Events.list(calendarId, { maxResults: 1, timeMin: new Date().toISOString() });
    });
    return { role: res.accessRole, name: res.summary || calendarId, tz: res.timeZone };
  } catch (err) {
    return { error: errorText_(err) };
  }
}

/** B にテスト用の予定を作って消す。 */
function probeWrite_(c) {
  var start = new Date(Date.now() + 3600 * 1000);
  var end = new Date(start.getTime() + 15 * 60 * 1000);
  var ev = Calendar.Events.insert({
    summary: '[同期] 書き込み確認',
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
    reminders: { useDefault: false, overrides: [] },
    // 消し損ねても次の照合で消えるように目印を付ける（syncSrc がないので対応なしになる）
    extendedProperties: { private: { syncOwner: c.owner } },
  }, c.targetId, { sendUpdates: 'none' });
  Calendar.Events.remove(c.targetId, ev.id, { sendUpdates: 'none' });
}

function errorText_(err) {
  return String((err && err.message) || err).replace(/^.*failed with error: /, '');
}
