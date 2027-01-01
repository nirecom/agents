"use strict";
// One pass over this PC's part of the cron jobs (#3383), under change.lock: the requests of the PM commands, then the
// decision who runs the cron jobs (decide.js), then the OS timers (timers.js). The answers stay apart: what becomes of
// the timer never changes who is in charge.
// Exit codes: 0 done / 1 a timer could not be registered or removed, or change.lock was not taken / 3 the timer was
// left as it is (undecided, unreadable, or disabled by hand).

const files = require("../../../hooks/lib/cron-jobs/files");
const jobLog = require("../../../hooks/lib/cron-jobs/job-log");
const { acquire, tryAcquire } = require("../../../hooks/lib/cron-jobs/lock");
const { selfStartTimeMs } = require("../../../hooks/lib/process-start-time");
const { createScheduler, oneLine } = require("./scheduler");
const { keepOne, releaseAll } = require("./timers");

const RUNNER_WAIT_MS = 120000;
const WAIT_MS = 240000;

// --- BEGIN temporary: audit-test-debt → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
const LEGACY_TIMER = { "legacy-audit": "audit-test-debt" };
// --- END temporary: audit-test-debt → cron-jobs migration ---

const nowOf = (deps) => new Date(typeof deps.now === "function" ? deps.now() : deps.now || Date.now());

function log(action, reason) {
  try { jobLog.appendDecision({ action, reason: oneLine(reason) }); } catch { /* the log never stops a change */ }
}

// otherRunner(runnerLock) -> why another runner counts as alive, or null. The lock is given back at once: a runner that
// starts now waits at change.lock, but would leave at once when it found runner.lock taken.
function otherRunner(runnerLock) {
  if (runnerLock) return null;
  const probe = tryAcquire(files.lockPath("runner"));
  probe.release();
  return probe.ok ? null : probe.reason;
}

function liftMark(deps, lines) {
  const started = Number.isFinite(deps.ownStartMs) ? deps.ownStartMs : selfStartTimeMs();
  try {
    files.liftUninstalled({ before: new Date(started).toISOString() });
  } catch (e) {
    lines.push(`The mark of the uninstall cannot be removed: ${oneLine(e.message)}`);
  }
}

// timerOnce(ctx, deps) -> a function that brings the timers to the wanted one at the first call and answers the same
// result to the later ones: the requests and the decision ask for the same timer.
function timerOnce(ctx, deps) {
  let settled = null;
  return async () => {
    if (settled) return settled;
    try {
      settled = await keepOne({ ...ctx, busy: otherRunner(ctx.runnerLock) }, deps);
    } catch (e) {
      const reason = oneLine(e.message);
      settled = { ok: false, code: 1, reason, lines: [reason] };
    }
    if (settled.reason || settled.lines.length > 0) log("run", settled.reason || settled.lines.join(" "));
    return settled;
  };
}

async function handleRequests(ctx, deps, registerTimer) {
  const process_ = deps.processRequests || require("./requests").processRequests;
  try {
    await process_({ now: ctx.now, repoDir: ctx.repoDir }, { ...deps, registerTimer });
  } catch (e) {
    const reason = `the requests of the PM commands could not be processed: ${oneLine(e.message)}`;
    log("requests", reason);
    ctx.lines.push(reason);
  }
}

async function decide(ctx, deps) {
  try {
    return await (deps.decideHost || require("./decide").decideHost)({ now: ctx.now, repoDir: ctx.repoDir, write: true }, deps);
  } catch (e) {
    return { action: "skip", reason: `record: the decision failed (${oneLine(e.message)})` };
  }
}

function applyRelease(ctx) {
  const busy = otherRunner(ctx.runnerLock);
  if (busy) return { code: 0, reason: null, lines: [`${busy}; that runner removes the timers when it ends.`] };
  const r = releaseAll(ctx);
  if (r.reason) log("release", r.reason);
  return r;
}

async function underLock(ctx, deps) {
  if (ctx.from === "installer") liftMark(deps, ctx.lines);
  let asked = null;
  const settle = timerOnce(ctx, deps);
  await handleRequests(ctx, deps, async () => (asked = await settle()));
  const { action, reason } = await decide(ctx, deps);
  log(action, reason);
  ctx.lines.push(`${action}: ${oneLine(reason)}`);
  let done;
  if (action === "run") done = await settle();
  else if (action === "release") done = applyRelease(ctx);
  else done = { code: asked && asked.code === 1 ? 1 : 3, lines: asked ? asked.lines : [] };
  return { code: done.code, action, lines: [...ctx.lines, ...done.lines] };
}

// reconcile({from, timer, runnerLock, repoDir}, deps) -> {code, action, lines}. timer is the timer that started this
// process. A caller that holds runner.lock passes it as runnerLock; it is given back here, before change.lock, so that
// whoever takes change.lock next sees no runner and applies its change itself.
async function reconcile({ from, timer, runnerLock, repoDir } = {}, deps = {}) {
  const own = LEGACY_TIMER[from] || timer;
  const waitMs = Number.isFinite(deps.changeWaitMs) ? deps.changeWaitMs : from === "runner" ? RUNNER_WAIT_MS : WAIT_MS;
  let change = null;
  try {
    change = await acquire(files.lockPath("change"), { waitMs });
    if (!change.ok) {
      log("skip", change.reason);
      return { code: 1, action: null, lines: [`Nothing was changed: ${change.reason}`] };
    }
    const scheduler = deps.scheduler || createScheduler();
    return await underLock({ from, timer: own, runnerLock, repoDir, scheduler, now: nowOf(deps), lines: [] }, deps);
  } finally {
    try { if (runnerLock) runnerLock.release(); } finally { if (change) change.release(); }
  }
}

module.exports = { reconcile };
