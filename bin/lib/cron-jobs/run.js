"use strict";
// The cron jobs runner (#3228 S6, #3383), behind `bin/cron-jobs run --timer <name> [--bash <path>]`. One start of an OS
// timer: handle the requests and decide what this PC does under change.lock, run the jobs that are owed one after
// another, then let reconcile.js bring the timer in line. runner.lock is held to the end; a second runner leaves at once.
// Exit: 0, also when this PC runs no job; 1 when a job or the finish failed, a log row could not be appended, or
// the job list could not be read. A failed job does not stop the next one.

const crypto = require("node:crypto");
const files = require("../../../hooks/lib/cron-jobs/files");
const jobLog = require("../../../hooks/lib/cron-jobs/job-log");
const { acquire, tryAcquire } = require("../../../hooks/lib/cron-jobs/lock");
const { nextSlot, parseSchedule, registeredTimes } = require("../../../hooks/lib/cron-jobs/schedule");
const { redactSecrets } = require("../../../hooks/lib/output-sanitize");
const { KPI_JOB, loadWork } = require("./job-list");
const { runJob } = require("./job-process");
const { createAgenda } = require("./agenda");

const CHANGE_WAIT_MS = 120 * 1000;
const FINISH_TIMEOUT_MS = 4 * 60 * 1000;
const WAIT_FOR_SLOT_MS = 5 * 60 * 1000;
const AFTER_SLOT_MS = 1000;

const say = (text) => process.stderr.write(`cron-jobs: ${text}\n`);
const textOf = (t) => `${t.h}:${String(t.m).padStart(2, "0")}`;

// fail(ctx, text): something went wrong that the exit code must show, but the run goes on.
function fail(ctx, text) {
  ctx.failed = true;
  say(text);
}

// append(ctx, kind, row) -> whether the row reached the job log.
function append(ctx, kind, row) {
  let r;
  try { r = ctx.log[kind](row); } catch (e) { r = { ok: false, error: e.message }; }
  if (r && r.ok === false) fail(ctx, `cannot append to ${files.logPath()}: ${r.error}`);
  return !(r && r.ok === false);
}

// ownTimers(ctx) -> the OS's timers of the name this run was started by, the loaded one first; [] when unknown.
async function ownTimers(ctx) {
  let r;
  try { r = await ctx.scheduler.list(); } catch (e) { r = { ok: false, reason: e.message }; }
  if (!r || !r.ok) {
    say(`cannot read the timers: ${(r && r.reason) || "no answer"}`);
    return [];
  }
  const own = r.timers.filter((t) => t.name === ctx.timer);
  return own.sort((a, b) => Number(b.state === "loaded") - Number(a.state === "loaded"));
}

// timesOf(timer) -> its registered times, or null when they cannot be read.
function timesOf(timer) {
  if (!timer || !Array.isArray(timer.times) || timer.times.length === 0) return null;
  const { times, error } = parseSchedule(timer.times.join(";"));
  return error === null ? times : null;
}

// correctMarker(ctx, times): the display and the manual measurement read the times from the marker. The caller holds
// change.lock. A marker of another timer is left to the finish.
function correctMarker(ctx, times) {
  const marker = files.readMarker();
  if (!marker || marker.name !== ctx.timer) return;
  const known = Array.isArray(marker.times) ? parseSchedule(marker.times.join(";")) : null;
  const want = times.map(textOf);
  if (known && known.error === null && known.times.map(textOf).join() === want.join()) return;
  try {
    files.writeMarker({ ...marker, times: want });
  } catch (e) {
    say(`cannot correct the times in ${files.markerPath()}: ${e.message}`);
  }
}

async function handleRequests(ctx, own) {
  const registered = own.length > 0 && own[0].state === "loaded" && /^cron-jobs(\.[ab])?$/.test(ctx.timer);
  try {
    await ctx.processRequests({ now: ctx.now(), repoDir: ctx.repoDir }, {
      registerTimer: () => (registered ? { ok: true, reason: null } : { ok: false, reason: `the timer ${ctx.timer} is not a loaded cron-jobs timer` }),
    });
  } catch (e) {
    say(`the requests were not handled: ${e.message}`);
  }
}

// prepare(ctx) -> {action, times}. Without change.lock nothing is written: the requests wait for the next start.
async function prepare(ctx) {
  const own = await ownTimers(ctx);
  const listed = timesOf(own[0]);
  const lock = await acquire(files.lockPath("change"), { waitMs: ctx.changeWaitMs });
  let decision;
  try {
    if (lock.ok) {
      if (listed) correctMarker(ctx, listed);
      await handleRequests(ctx, own);
    } else say(`${lock.reason}; the requests wait and nothing is written`);
    decision = await ctx.decideHost({ now: ctx.now(), repoDir: ctx.repoDir, write: lock.ok });
  } catch (e) {
    fail(ctx, `cannot decide what this PC does: ${redactSecrets(e.message)}`);
    decision = { action: "skip", reason: `record: the decision failed (${e.message})` };
  } finally {
    lock.release();
  }
  append(ctx, "appendDecision", { action: decision.action, reason: redactSecrets(String(decision.reason || "")) });
  return { action: decision.action, times: listed || registeredTimes() };
}

// gatesOf(ctx, targets) -> {key: gate} of every key the job list names.
function gatesOf(ctx, targets) {
  let known;
  const pmsAndNames = () => {
    if (!known) {
      const { targetPms, targetRepo } = require("../../../hooks/lib/cron-jobs/target-repo");
      const target = targetRepo({ repoDir: ctx.repoDir });
      known = { pms: targetPms({ repoDir: ctx.repoDir, target }).pms, repoNames: target.names };
    }
    return known;
  };
  const gates = {};
  for (const key of new Set(targets.map((t) => t.key).filter(Boolean))) {
    try {
      gates[key] = ctx.keyGate(key, pmsAndNames());
    } catch (e) {
      fail(ctx, `cannot read ${key}: ${e.message}`);
      gates[key] = { on: false, off: false, reason: `key: ${e.message}` };
    }
    if (!gates[key].on) say(`${key}: ${gates[key].reason}`);
  }
  return gates;
}

// startJob(ctx, job, targets) -> whether it was started and both rows are in the log. A job whose start row cannot be
// written is not started: its attempts could not be counted, and it could run without end.
async function startJob(ctx, job, targets) {
  const row = { run_id: crypto.randomUUID(), name: job.name, targets };
  if (!append(ctx, "appendStart", row)) return false;
  const args = job.name === KPI_JOB ? targets.flatMap((t) => ["--target", `${t.id}=${t.slot},${t.attempt}`]) : [];
  const from = ctx.now().getTime();
  const result = await runJob(job, args, { bash: ctx.bash, runId: row.run_id, spawnJob: ctx.spawnJob });
  if (result.exit_code !== 0) ctx.failed = true;
  say(`${job.name} exit=${result.exit_code}`);
  return append(ctx, "appendEnd", { ...row, exit_code: result.exit_code, duration_ms: ctx.now().getTime() - from, stdout_tail: result.stdout_tail, stderr_tail: result.stderr_tail });
}

// runJobs(ctx, times): starts what is owed until nothing is. A slot that comes while a job runs is taken over here,
// because the OS starts no second runner; so is one less than five minutes away.
async function runJobs(ctx, times) {
  const { jobs, targets, errors } = loadWork({ jobsPath: ctx.jobsPath, kpis: ctx.kpis });
  for (const e of errors) fail(ctx, e);
  const gates = gatesOf(ctx, targets);
  if (!Object.values(gates).some((g) => g.on)) return;
  const agenda = createAgenda({ now: ctx.now(), times, targets, gates, readLog: ctx.log.readRows });
  for (;;) {
    const now = ctx.now();
    const next = agenda.next(now);
    if (next) {
      const logged = await startJob(ctx, jobs.find((j) => j.name === next.job), next.targets);
      if (!logged) agenda.giveUp(next);
      continue;
    }
    const left = Date.parse(nextSlot({ now, times })) - now.getTime();
    if (left >= WAIT_FOR_SLOT_MS) return;
    await ctx.sleep(left + AFTER_SLOT_MS);
  }
}

// finish(ctx, lock, deps): reconcile gets the node and bash the timer was registered with, or else those of this run.
async function finish(ctx, lock, deps) {
  let timer;
  try {
    const marker = files.readMarker() || {};
    const passed = Object.fromEntries(["scheduler", "decideHost", "processRequests", "now", "changeWaitMs"].filter((k) => deps[k] !== undefined).map((k) => [k, deps[k]]));
    const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ctx.finishTimeoutMs); });
    const done = Promise.resolve(ctx.reconcile({ from: "runner", timer: ctx.timer, runnerLock: lock, repoDir: ctx.repoDir }, {
      ...passed, scheduler: ctx.scheduler, node: marker.node || process.execPath, bash: marker.bash || ctx.bash,
    }));
    const r = await Promise.race([done, limit]);
    if (r === null) return fail(ctx, `the finish took longer than ${ctx.finishTimeoutMs} ms`);
    for (const line of r.lines || []) say(line);
    if (r.code === 1) ctx.failed = true;
  } catch (e) {
    fail(ctx, `the finish failed: ${redactSecrets(e.message)}`);
  } finally {
    clearTimeout(timer);
  }
}

function contextOf({ timer, bash, repoDir }, deps) {
  return {
    timer, bash: bash || null, repoDir: repoDir || deps.repoDir || files.mainCheckout(), failed: false,
    scheduler: deps.scheduler || require("./scheduler").createScheduler(),
    decideHost: deps.decideHost || require("./decide").decideHost,
    keyGate: deps.keyGate || require("./decide").keyGate,
    processRequests: deps.processRequests || require("./requests").processRequests,
    reconcile: deps.reconcile || require("./reconcile").reconcile,
    now: () => new Date(deps.now ? deps.now() : Date.now()),
    sleep: deps.sleep || ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); })),
    log: deps.log || jobLog, spawnJob: deps.spawnJob, jobsPath: deps.jobsPath, kpis: deps.kpis,
    changeWaitMs: deps.changeWaitMs === undefined ? CHANGE_WAIT_MS : deps.changeWaitMs,
    finishTimeoutMs: deps.finishTimeoutMs === undefined ? FINISH_TIMEOUT_MS : deps.finishTimeoutMs,
  };
}

// runCronJobs({timer, bash, repoDir}, deps) -> exit code. The caller ends the process with it: a finish over its limit
// is still running then.
async function runCronJobs(args, deps = {}) {
  const lock = tryAcquire(files.lockPath("runner"));
  if (!lock.ok) {
    say(`${lock.reason}; this start does nothing`);
    return 0;
  }
  try {
    const ctx = contextOf(args, deps);
    try {
      const { action, times } = await prepare(ctx);
      if (action === "run") await runJobs(ctx, times);
    } catch (e) {
      fail(ctx, `stopped by an error: ${redactSecrets(e.message)}`);
    }
    await finish(ctx, lock, deps);
    return ctx.failed ? 1 : 0;
  } finally {
    lock.release();
  }
}

module.exports = { runCronJobs };
