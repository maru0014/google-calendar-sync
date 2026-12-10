/**
 * 照合の本体。同時に動く照合は 1 つだけにする。
 */

const TIME_BUDGET_MS = 5 * 60 * 1000;
let START_ = 0;

function timeUp_() {
  return Date.now() - START_ > TIME_BUDGET_MS;
}

/**
 * ロックを取って照合する。ロックを取れなければ旗（RERUN）を立てて終わり、
 * 実行中の照合か、1 分後の resyncOnce がその旗を拾う。
 */
function syncAll(reason) {
  START_ = Date.now();
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    props.setProperty('RERUN', '1');
    return false;
  }
  let done = true;
  try {
    do {
      props.deleteProperty('RERUN');
      done = runOnce_(reason);
    } while (done && props.getProperty('RERUN') && !timeUp_());
  } finally {
    lock.releaseLock();
  }
  // 打ち切ったとき、またはロック解放の前後に旗が立ったときは 1 分後にもう一度照合する
  if (!done || props.getProperty('RERUN')) scheduleResync_();
  return done;
}

/** 1 回分の照合。最後まで終えたら true、時間切れで打ち切ったら false。 */
function runOnce_(reason) {
  const cfg = loadConfig_();
  assertSameTimeZone_(cfg);
  const { rules, errors } = loadSheets_(cfg);
  if (errors.length > 0) {
    // 不正な行を飛ばして続けると、#SKIP で隠すはずの予定が B に出るおそれがある。B に触らず止める
    throw new Error(`タイトル規則・色・設定に不正な箇所があるため同期を止めました。\n${errors.join('\n')}`);
  }
  const win = window_(cfg);
  const ops = diff(listSource_(cfg, win), listTarget_(cfg, win), rules, cfg);

  if (cfg.dryRun) {
    writeLog_({
      reason: `${reason} (DRY_RUN)`,
      n: { insert: ops.insert.length, update: ops.update.length, remove: ops.remove.length },
      done: true,
      errors,
      detail: describeOps_(ops),
    });
    return true;
  }

  const { n, done } = applyOps_(cfg, ops);
  const total = n.insert + n.update + n.remove;
  if (total > 0 || !done || cfg.logZero) {
    writeLog_({ reason, n, done, errors });
  }
  return done;
}

/**
 * シート「色」と「タイトル規則」を読み、色を B のラベル ID に変える。既定の色のラベル ID は cfg.defaultLabel に入れる。
 * @return {{rules: Array<Object>, errors: Array<string>}}
 */
function loadSheets_(cfg) {
  const { palette, errors: colorErrors } = loadColors_();
  const { rules, errors: ruleErrors } = loadRules_(cfg, palette);
  const errors = [...colorErrors, ...ruleErrors];
  const defaultHex = colorHexOf(cfg.defaultColorName, palette);
  if (defaultHex === undefined) errors.push(`設定「既定の色」: 「${cfg.defaultColorName}」が「色」シートにありません`);
  cfg.defaultLabel = null;
  if (errors.length > 0 || (!defaultHex && !rules.some((r) => r.color))) return { rules, errors };
  const assigned = assignLabels(rules, defaultHex, listLabels_(cfg.targetId));
  cfg.defaultLabel = assigned.defaultLabel;
  return { rules, errors: assigned.errors };
}

function scheduleResync_() {
  deleteTriggersOf_('resyncOnce');
  ScriptApp.newTrigger('resyncOnce').timeBased().after(60 * 1000).create();
}

function deleteTriggersOf_(handler) {
  for (const t of ScriptApp.getProjectTriggers()) {
    if (t.getHandlerFunction() === handler) ScriptApp.deleteTrigger(t);
  }
}

function describeOps_(ops) {
  const fmt = (b) => `${b.start.date || b.start.dateTime} ${b.summary}`;
  return JSON.stringify({
    insert: ops.insert.map(fmt),
    update: ops.update.map((u) => `${u.id} -> ${fmt(u.body)}`),
    remove: ops.remove,
  });
}
