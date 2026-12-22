/**
 * 接続設定（スクリプト プロパティ）のフォームと、権限のチェック。
 * メニュー「同期 → 接続設定…」から開く。
 */

const ROLE_LABEL = {
  owner: 'オーナー',
  writer: 'すべての予定の詳細の変更や表示ができます',
  reader: '予定の詳細の表示',
  freeBusyReader: '予定の表示（時間枠のみ、詳細は非表示）',
};

/** メニュー「接続設定…」。 */
function showConnectionDialog() {
  const html = HtmlService.createHtmlOutputFromFile('ConnectionDialog')
    .setWidth(560)
    .setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, '接続設定');
}

/**
 * フォームの初期値と、選べるカレンダーの一覧を返す（google.script.run から呼ぶ）。
 * 保存済みの値は必ず返す。カレンダー一覧が取れなくても失敗にせず、warnings で知らせる。
 */
function getConnectionForm() {
  const props = PropertiesService.getScriptProperties();
  const warnings = [];
  let calendars = [];
  try {
    calendars = listCalendars_();
  } catch (err) {
    warnings.push(`カレンダーの一覧を読めませんでした。ID を直接入力してください。（${errorText_(err)}）`);
  }
  const dryRun = props.getProperty('DRY_RUN');
  return {
    sourceId: props.getProperty('SOURCE_CALENDAR_ID') || '',
    targetId: props.getProperty('TARGET_CALENDAR_ID') || '',
    dryRun: dryRun === null
      ? true // 初めて設定するときは DRY_RUN から始める
      : dryRun.toLowerCase() === 'true',
    calendars,
    roleLabel: ROLE_LABEL,
    scriptTimeZone: Session.getScriptTimeZone(),
    warnings,
  };
}

function listCalendars_() {
  const calendars = [];
  let pageToken;
  do {
    const res = Calendar.CalendarList.list({ maxResults: 250, pageToken, showHidden: true });
    for (const c of res.items || []) {
      calendars.push({ id: c.id, summary: c.summaryOverride || c.summary || c.id, role: c.accessRole });
    }
    pageToken = res.nextPageToken;
  } while (pageToken);
  return calendars;
}

/** 保存せずにチェックだけする（google.script.run から呼ぶ）。 */
function checkConnectionOnly(form) {
  const { values, errors } = validateConnectionInput(form);
  if (errors.length) return { saved: false, errors, results: [] };
  return { saved: false, errors: [], results: checkConnection_(withOwner_(values)) };
}

/** スクリプト プロパティに保存してからチェックする（google.script.run から呼ぶ）。 */
function saveConnection(form) {
  const { values, errors } = validateConnectionInput(form);
  if (errors.length) return { saved: false, errors, results: [] };
  PropertiesService.getScriptProperties().setProperties({
    SOURCE_CALENDAR_ID: values.sourceId,
    TARGET_CALENDAR_ID: values.targetId,
    DRY_RUN: values.dryRun ? 'true' : 'false',
  });
  return { saved: true, errors: [], results: checkConnection_(withOwner_(values)) };
}

function withOwner_({ sourceId, targetId, dryRun }) {
  return {
    sourceId,
    targetId,
    dryRun,
    owner: PropertiesService.getScriptProperties().getProperty('SYNC_OWNER') || DEFAULT_OWNER,
  };
}

/**
 * フォームの入力を検査する。GAS の API を使わないので node でテストできる。
 * @return {{values: {sourceId: string, targetId: string, dryRun: boolean}, errors: Array<string>}}
 */
function validateConnectionInput(form) {
  const f = form || {};
  const values = {
    sourceId: String(f.sourceId ?? '').trim(),
    targetId: String(f.targetId ?? '').trim(),
    dryRun: f.dryRun === true || f.dryRun === 'true' || f.dryRun === 'on',
  };
  const errors = [];
  for (const [key, label] of [['sourceId', 'A（同期元）'], ['targetId', 'B（同期先）']]) {
    const s = values[key];
    if (!s) errors.push(`${label}のカレンダー ID を入力してください。`);
    else if (/\s/.test(s) || s.length > 255) errors.push(`${label}のカレンダー ID の形式が正しくありません。`);
  }
  if (values.sourceId && values.sourceId === values.targetId) {
    errors.push('A と B に同じカレンダーは指定できません。');
  }
  return { values, errors };
}

/** 権限が足りているか。need は 'read'（詳細を読める）か 'write'（予定を変更できる）。 */
function hasAccess(role, need) {
  const allowed = need === 'write' ? ['owner', 'writer'] : ['owner', 'writer', 'reader'];
  return allowed.includes(role);
}

function roleLabel_(role) {
  return ROLE_LABEL[role] || role || '不明';
}

/**
 * 接続と権限を確かめる。各項目は {name, status: 'ok'|'ng'|'skip', message}。
 * @param {{sourceId: string, targetId: string, dryRun: boolean, owner: string}} c
 */
function checkConnection_(c) {
  const results = [];
  const add = (name, status, message) => results.push({ name, status, message });
  const scriptTz = Session.getScriptTimeZone();

  const a = probeAccess_(c.sourceId);
  if (a.error) {
    add('A の読み取り', 'ng', `A のカレンダーを開けません。ID が正しいか、このアカウントに共有されているかを確かめてください。（${a.error}）`);
  } else if (!hasAccess(a.role, 'read')) {
    add('A の読み取り', 'ng', `「${a.name}」への権限が「${roleLabel_(a.role)}」です。予定のタイトルを読むには「予定の詳細の表示」以上が必要です。`);
  } else {
    add('A の読み取り', 'ok', `「${a.name}」を読めます（権限: ${roleLabel_(a.role)}）。`);
  }

  const b = probeAccess_(c.targetId);
  let bWritable = false;
  if (b.error) {
    add('B の書き込み権限', 'ng', `B のカレンダーを開けません。B のオーナーに、このアカウントへ「すべての予定の詳細の変更や表示ができます」の権限で共有してもらってください。（${b.error}）`);
  } else if (!hasAccess(b.role, 'write')) {
    add('B の書き込み権限', 'ng', `「${b.name}」への権限が「${roleLabel_(b.role)}」です。B のオーナーに「すべての予定の詳細の変更や表示ができます」の権限へ上げてもらってください。`);
  } else {
    bWritable = true;
    add('B の書き込み権限', 'ok', `「${b.name}」に書き込めます（権限: ${roleLabel_(b.role)}）。`);
  }

  if (a.error || b.error) {
    add('タイムゾーン', 'skip', 'A か B を開けないため確かめていません。');
  } else if (a.tz === scriptTz && b.tz === scriptTz) {
    add('タイムゾーン', 'ok', `A・B・スクリプトがすべて ${scriptTz} です。`);
  } else {
    add('タイムゾーン', 'ng', `スクリプト=${scriptTz}、A=${a.tz}、B=${b.tz}。違うと範囲の端の終日予定で作成と削除がくり返されるため、同期は止まります。カレンダーの設定でタイムゾーンを合わせてください。`);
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
      add('B への書き込みテスト', 'ng', `テスト用の予定を作れませんでした。（${errorText_(err)}）`);
    }
  }
  return results;
}

/** events.list の応答から、このアカウントの権限・カレンダー名・TZ を得る。 */
function probeAccess_(calendarId) {
  try {
    const res = withRetry_(() =>
      Calendar.Events.list(calendarId, { maxResults: 1, timeMin: new Date().toISOString() }));
    return { role: res.accessRole, name: res.summary || calendarId, tz: res.timeZone };
  } catch (err) {
    return { error: errorText_(err) };
  }
}

/** B にテスト用の予定を作って消す。 */
function probeWrite_(c) {
  const start = new Date(Date.now() + 3600 * 1000);
  const end = new Date(start.getTime() + 15 * 60 * 1000);
  const ev = Calendar.Events.insert({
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
  return String(err?.message || err).replace(/^.*failed with error: /, '');
}
