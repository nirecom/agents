"use strict";
// Brings the OS timers of this PC to the one wanted timer (#3383): a loaded timer is found or registered first, then the
// install marker follows it, and only then every other name goes. A stop anywhere leaves a timer that starts the rest.
// Who is in charge of the repo is no question here: nothing in this file reads or changes the shared record.
// Every result is {ok, code, reason, lines}: ok = a loaded timer runs the cron jobs, code = the exit code of `reconcile`.

const fs = require("node:fs");
const path = require("node:path");
const files = require("../../../hooks/lib/cron-jobs/files");
const { parseSchedule } = require("../../../hooks/lib/cron-jobs/schedule");
const targets = require("../../../hooks/lib/cron-jobs/target-repo");
const { idOf, oneLine } = require("./scheduler");

const NAME = "cron-jobs";
const SIDES = ["cron-jobs.a", "cron-jobs.b"];
const NEW_NAMES = [NAME, ...SIDES];
const BY_USER = ["installer", "pm"];
const VERSION = 1;
const WAY_TO_STOP = "to stop measuring, set RUN_QCD_KPI=off and RUN_AUDIT_TEST_DEBT=off";

const result = (code, reason, lines, ok = code === 0) => ({ ok, code, reason, lines });
const otherSide = (name) => SIDES.find((s) => s !== name);

function samePath(a, b) {
  if (a === b) return true;
  if (process.platform !== "win32" || typeof a !== "string" || typeof b !== "string") return false;
  const plain = (p) => p.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
  return plain(a) === plain(b);
}
const sameTimes = (a, b) => {
  const key = (times) => (Array.isArray(times) ? times.map((t) => String(t).replace(/^0(?=\d:)/, "")).sort().join(";") : null);
  return key(a) !== null && key(a) === key(b);
};
const isWanted = (t, want) => t.state === "loaded" && NEW_NAMES.includes(t.name) && sameTimes(t.times, want.times)
  && t.command !== null && ["node", "root", "bash"].every((k) => samePath(t.command[k], want[k]));

// disabledByHand(timers): a new name is disabled and none is loaded.
function disabledByHand(timers) {
  const ours = timers.filter((t) => NEW_NAMES.includes(t.name));
  return ours.some((t) => t.state === "disabled") && !ours.some((t) => t.state === "loaded");
}

// The node this process runs on; fnm's per-shell copy is gone after the shell, what it points at stays.
function thisNode() {
  const own = process.execPath;
  if (!/[\\/]fnm_multishells[\\/]/.test(own)) return own;
  try { return fs.realpathSync(own); } catch { return own; }
}

const existing = (p) => (typeof p === "string" && path.isAbsolute(p) && fs.existsSync(p) ? p : null);

function wantedBash(deps, marker) {
  const known = deps.bash || (marker && existing(marker.bash));
  if (known) return { path: known };
  const got = require("./bash").resolveCronJobsBash();
  return got.ok ? { path: got.path } : { path: null, reason: oneLine(got.reason) };
}

// wanted({from}, deps) -> {times, node, root, bash, notes, error}. A job's own start keeps the node and bash of the
// marker: a scheduler's PATH finds neither the version manager nor the right bash.
function wanted({ from }, deps) {
  const marker = files.readMarker();
  const schedule = parseSchedule(files.configValue("CRON_JOBS_SCHEDULE"));
  const bash = wantedBash(deps, marker);
  return {
    times: schedule.times.map((t) => `${t.h}:${String(t.m).padStart(2, "0")}`),
    node: deps.node || (from !== "installer" && marker && existing(marker.node)) || existing(process.env.CRON_JOBS_NODE) || thisNode(),
    root: deps.root || files.mainCheckout(),
    bash: bash.path,
    notes: schedule.error ? [oneLine(schedule.error)] : [],
    error: bash.path ? null : bash.reason,
  };
}

async function repoName({ repoDir }, deps, marker) {
  const known = (marker && marker.repo) || null;
  try {
    const target = await (deps.targetRepo || targets.targetRepo)({ repoDir: repoDir || files.mainCheckout() });
    return target.names.find(targets.isForgeName) || known;
  } catch {
    return known;
  }
}

// syncMarker(ctx, timer, base): the marker says what the scheduler holds for timer; base fills what it could not tell.
function syncMarker(ctx, timer, base) {
  const have = files.readJson(files.markerPath());
  if (have.present && have.value === null) throw new Error(`${have.reason}; it was left as it is`);
  const from = base || {};
  const command = timer.command || {};
  const next = { v: VERSION, scheduler: timer.scheduler, name: timer.name };
  next.times = timer.times && !sameTimes(timer.times, from.times) ? timer.times : from.times || timer.times || null;
  for (const k of ["node", "bash", "root"]) next[k] = command[k] || from[k] || null;
  next.repo = ctx.repo;
  const old = have.value || {};
  if (Object.keys(next).every((k) => JSON.stringify(next[k]) === JSON.stringify(old[k]))) return;
  files.writeMarker({ v: VERSION, ts: ctx.now.toISOString(), ...next });
}

function onLaunchd(timers) {
  if (timers.some((t) => t.scheduler === "launchd")) return true;
  return process.platform === "darwin" && !timers.some((t) => t.scheduler === "task-scheduler" || t.scheduler === "systemd");
}

// placeFor(ctx, timers) -> {name, stays}: the name to register, and the loaded launchd side that runs until then when both
// sides are loaded. The other schedulers replace a registration in one step, so they need one name only.
function placeFor(ctx, timers) {
  if (!onLaunchd(timers)) return { name: NAME, stays: null };
  const loaded = timers.filter((t) => t.state === "loaded" && SIDES.includes(t.name));
  if (loaded.length === 0) return { name: SIDES[0], stays: null };
  if (loaded.length === 1) return { name: otherSide(loaded[0].name), stays: null };
  const marked = (files.readMarker() || {}).name;
  const keep = [ctx.timer, marked].find((n) => SIDES.includes(n)) || SIDES[0];
  return { name: otherSide(keep), stays: loaded.find((t) => t.name === keep) };
}

// afterFailure(ctx): the uninstall that wrote its mark during the registration must find no timer left.
function afterFailure(ctx, reason) {
  const lines = [`The timer could not be registered: ${reason}`];
  if (files.readUninstalled().present) {
    const gone = releaseAll(ctx);
    lines.push("The cron jobs were uninstalled meanwhile.", ...gone.lines);
  }
  return result(1, reason, lines);
}

// madeOne(ctx, name, before, after) -> the timer the registration made, or null when the list does not show which it is.
function madeOne(ctx, name, before, after) {
  const loaded = after.filter((t) => t.name === name && t.state === "loaded");
  const known = before.map((t) => JSON.stringify(t));
  const fresh = loaded.filter((t) => !known.includes(JSON.stringify(t)));
  return after.find((t) => isWanted(t, ctx.want)) || (loaded.length === 1 && loaded[0]) || (fresh.length === 1 && fresh[0]) || null;
}

// register(ctx, timers) -> {timer, timers} or {end}.
function register(ctx, timers) {
  const { name, stays } = placeFor(ctx, timers);
  if (stays) syncMarker(ctx, stays, files.readMarker());
  const { times, node, bash } = ctx.want;
  const made = ctx.scheduler.register({ name, times, node, bash, timer: ctx.timer });
  if (!made.ok) return { end: afterFailure(ctx, oneLine(made.output) || (made.timedOut ? "timed out" : `exit ${made.exitCode}`)) };
  const again = ctx.scheduler.list();
  if (!again.ok) {
    const reason = `the timers cannot be read after the registration: ${oneLine(again.reason)}`;
    return { end: result(3, reason, [`${reason}. Nothing was removed; the next start goes on.`]) };
  }
  const timer = madeOne(ctx, name, timers, again.timers);
  return timer ? { timer, timers: again.timers } : { end: afterFailure(ctx, `${name} is not loaded after its registration`) };
}

const leftText = (r) => [r.leftovers.map(idOf).join(", "), oneLine(r.output)].filter(Boolean).join("; ") || "the reason is unknown";

// releaseAll(ctx): every name goes, whatever its state; the script finds them itself, so an unreadable list does not stop it.
function releaseAll({ scheduler, timer }) {
  const r = scheduler.release({ timer });
  if (r.ok) return result(0, null, ["The timers of this PC are removed."], false);
  const reason = `these timers could not be removed: ${leftText(r)}`;
  return result(1, reason, [reason]);
}

// converge(ctx, timers, {removeOthers}) — see the file header for the order.
function converge(ctx, timers, { removeOthers }) {
  if (ctx.want.error) return result(1, ctx.want.error, [ctx.want.error]);
  let have = { timer: timers.find((t) => isWanted(t, ctx.want)), timers };
  const lines = [...ctx.want.notes];
  if (!have.timer) {
    have = register(ctx, timers);
    if (have.end) return { ...have.end, lines: [...lines, ...have.end.lines] };
    lines.push(disabledByHand(timers)
      ? `The timer ${have.timer.name} had been disabled by hand and is enabled again; ${WAY_TO_STOP}.`
      : `The timer ${have.timer.name} is registered at ${ctx.want.times.join(" and ")}.`);
  }
  syncMarker(ctx, have.timer, ctx.want);
  // --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
  // deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
  fs.rmSync(files.legacyMarkerPath(), { force: true });
  // --- END temporary: nightly-jobs → cron-jobs migration ---
  const keep = idOf(have.timer);
  if (removeOthers && have.timers.some((t) => idOf(t) !== keep)) {
    const r = ctx.scheduler.release({ keep, timer: ctx.timer });
    if (!r.ok) {
      const reason = `other timers than ${keep} could not be removed: ${leftText(r)}`;
      return result(1, reason, [...lines, reason], true);
    }
  }
  return result(0, null, lines, true);
}

// underRunner(ctx, timers): a runner is alive and applies the change when it ends, so only a PC without any timer gets one.
function underRunner(ctx, timers) {
  const byHand = disabledByHand(timers);
  if (byHand && BY_USER.includes(ctx.from)) {
    const reason = "the timer is disabled by hand and a runner is alive";
    return result(3, reason, [`${reason}; run the installer again after the runner has ended.`]);
  }
  if (!timers.some((t) => t.state === "loaded" || t.state === "disabled")) return converge(ctx, timers, { removeOthers: false });
  return result(0, byHand ? "the timer is disabled by hand" : null, [`${ctx.busy}; that runner applies the change when it ends.`], !byHand);
}

// keepOne({from, timer, repoDir, scheduler, now, busy}, deps): the decision is `run`. busy says which other runner is alive,
// or is null.
async function keepOne(given, deps) {
  const listed = given.scheduler.list();
  if (!listed.ok) {
    const reason = `the timers of this PC cannot be read: ${oneLine(listed.reason)}`;
    return result(3, reason, [`${reason}. Nothing was changed.`]);
  }
  const ctx = { ...given, want: wanted(given, deps), repo: await repoName(given, deps, files.readMarker()) };
  if (ctx.busy) return underRunner(ctx, listed.timers);
  if (disabledByHand(listed.timers) && !BY_USER.includes(ctx.from)) {
    const reason = "the timer is disabled by hand";
    return result(3, reason, [`${reason} and was left so; ${WAY_TO_STOP}. Running the installer enables it again.`]);
  }
  return converge(ctx, listed.timers, { removeOthers: true });
}

module.exports = { keepOne, releaseAll };
