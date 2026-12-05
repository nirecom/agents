#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/owner-liveness.js, hooks/pm-session/pm-lock.js
// Tags: TL2, hooks, owner-liveness, pm-lock, worker-dispatch, fail-closed, scope:issue-specific
// #3119: ownerLiveness(owner, {startTimeOf, budgetMs, now, uptimeMs, kill}) -> "alive" | "dead" |
// "unknown", and ownerRecord({timeoutSeconds}). kill / startTimeOf / uptimeMs / now are injected,
// so no real process is probed except in the PM lock cases, which only signal 0 a pid.
// TL3 gap (what this test does NOT catch):
// - a real reboot, a real pid reuse, and a slow PowerShell start-time probe on a live host;
// - the hook's own 5 s timeout killing a probe mid-spawn (the budget arithmetic is checked instead).

const os = require("os");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f3119-owner-liveness");
const { check, eq } = F;
const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

const OL = () => F.mod("hooks/lib/owner-liveness.js");
const PST = () => F.mod("hooks/lib/process-start-time.js");
const HOST = os.hostname();
const NOW = Date.parse("2026-12-05T00:00:00.000Z");
const UP = 5000000;
const START = 1700000000000;
const iso = (ms) => new Date(ms).toISOString();

// One dispatch owner as ownerRecord writes it: deadline_at is an ISO time, like `at`.
function owner(o) {
  return Object.assign({
    at: iso(NOW - 60000), pid: 4242, start_ms: START, host: HOST, platform: process.platform,
    uptime_ms: UP - 60000, deadline_at: iso(NOW + 600000),
  }, o || {});
}
function spy(result) {
  const calls = [];
  const fn = (pid, opts) => { calls.push({ pid, opts: opts || {} }); return typeof result === "function" ? result(pid, opts) : result; };
  fn.calls = calls;
  return fn;
}
function killer(code) {
  const calls = [];
  const fn = (pid, sig) => {
    calls.push([pid, sig]);
    if (code) { const e = new Error(code); e.code = code; throw e; }
    return true;
  };
  fn.calls = calls;
  return fn;
}
// liveness(o, opts) — ownerLiveness with the fixed clock and a live pid unless opts says otherwise.
function liveness(o, opts) {
  const p = Object.assign({ now: NOW, uptimeMs: UP, budgetMs: 1000, kill: killer(null) }, opts || {});
  return OL().ownerLiveness(o, p);
}
const match = (ms) => ({ ok: true, ms: ms === undefined ? START : ms });

function aliveWhenStartMatches() {
  const st = spy(match());
  check("alive: a live pid whose start time matches, inside the deadline", () => eq(liveness(owner(), { startTimeOf: st }), "alive", "verdict"));
  check("alive: the start time is read once, for the owner's pid", () => eq(st.calls.map((c) => c.pid), [4242], "probed pids"));
}

function timeoutIsUnknown() {
  const st = spy({ ok: false, reason: "timeout" });
  check("timeout: an unreadable start time is unknown, never dead", () => eq(liveness(owner(), { startTimeOf: st }), "unknown", "verdict"));
  const bad = spy({ ok: false, reason: "spawn_failed" });
  check("spawn failure: unknown", () => eq(liveness(owner(), { startTimeOf: bad }), "unknown", "verdict"));
}

function budgetBoundsTheProbe() {
  const none = spy(match());
  check("budget 0: no start-time probe is spawned", () => {
    eq(liveness(owner(), { startTimeOf: none, budgetMs: 0 }), "unknown", "verdict");
    eq(none.calls.length, 0, "startTimeOf calls");
  });
  const some = spy(match());
  check("budget 800: the probe's timeoutMs stays within the budget", () => {
    liveness(owner(), { startTimeOf: some, budgetMs: 800 });
    const t = some.calls.map((c) => c.opts.timeoutMs);
    return t.length === 1 && Number.isFinite(t[0]) && t[0] > 0 && t[0] <= 800 ? null : `timeoutMs=${F.show(t)}`;
  });
}

function rebootIsDeadWithoutSpawn() {
  const st = spy(match());
  check("reboot: uptime more than 10 min below the recorded one is dead, decided without a start-time probe", () => {
    eq(liveness(owner({ uptime_ms: UP + 600001 }), { startTimeOf: st }), "dead", "verdict");
    eq(st.calls.length, 0, "startTimeOf calls");
  });
  check("reboot boundary: exactly 10 min below is not a reboot", () => eq(liveness(owner({ uptime_ms: UP + 600000 }), { startTimeOf: spy(match()) }), "alive", "verdict"));
}

function pidReuseIsDead() {
  check("pid reuse: a start time 2001 ms away is dead", () => eq(liveness(owner(), { startTimeOf: spy(match(START + 2001)) }), "dead", "verdict"));
  check("pid reuse: a start time 2001 ms earlier is dead", () => eq(liveness(owner(), { startTimeOf: spy(match(START - 2001)) }), "dead", "verdict"));
  check("slack: a start time exactly 2000 ms away is the same process", () => eq(liveness(owner(), { startTimeOf: spy(match(START + 2000)) }), "alive", "verdict"));
}

function foreignOrMissingOwnerIsUnknown() {
  for (const [name, o] of [["other host", owner({ host: `${HOST}-other` })], ["other platform", owner({ platform: process.platform === "win32" ? "linux" : "win32" })]]) {
    const st = spy(match());
    const k = killer("ESRCH");
    check(`${name}: unknown, with no signal and no probe`, () => {
      eq(liveness(o, { startTimeOf: st, kill: k }), "unknown", "verdict");
      eq([k.calls.length, st.calls.length], [0, 0], "[kill calls, startTimeOf calls]");
    });
  }
  check("no owner (a legacy ISO marker reads as none): unknown", () => {
    eq(liveness(null, { startTimeOf: spy(match()) }), "unknown", "null owner");
    eq(liveness(undefined, { startTimeOf: spy(match()) }), "unknown", "undefined owner");
  });
}

function expiredLiveIsUnknown() {
  const st = spy(match());
  const o = owner({ deadline_at: iso(NOW - 1000) });
  check("past deadline: a live pid with a matching start time is unknown", () => eq(liveness(o, { startTimeOf: st }), "unknown", "verdict"));
  check("past deadline: the start time is still read (pid reuse stays detectable)", () => eq(st.calls.length, 1, "startTimeOf calls"));
  check("past deadline + pid reuse: dead", () => eq(liveness(o, { startTimeOf: spy(match(START + 5000)) }), "dead", "verdict"));
}

function signalErrors() {
  const st = spy(match());
  check("ESRCH: dead, with no start-time probe", () => {
    eq(liveness(owner(), { startTimeOf: st, kill: killer("ESRCH") }), "dead", "verdict");
    eq(st.calls.length, 0, "startTimeOf calls");
  });
  check("EPERM: the pid counts as alive (then its start time decides)", () => eq(liveness(owner(), { startTimeOf: spy(match()), kill: killer("EPERM") }), "alive", "verdict"));
}

// --- PM lock: withPmLock's own behavior (pinned now), then ownerLiveness on the same payloads. ---
function deadPid() {
  const r = spawnSync(process.execPath, ["-e", ""], { timeout: 30000 });
  return r.pid;
}
function pmScenarios() {
  const self = PST().selfStartTimeMs();
  const at = new Date().toISOString();
  const dead = deadPid();
  const live = process.pid;
  return [
    { name: "dead pid, same host", p: { pid: dead, start_ms: 1, token: "t", host: HOST, at }, st: match(1), steal: true },
    { name: "dead pid, no host", p: { pid: dead, start_ms: 1, token: "t", at }, st: match(1), steal: true },
    { name: "live pid, start time 10 s away", p: { pid: live, start_ms: self + 10000, token: "t", host: HOST, at }, st: match(self), steal: true },
    { name: "live pid, start time matches", p: { pid: live, start_ms: self, token: "t", host: HOST, at }, st: match(self), steal: false },
    { name: "live pid, start time unreadable", p: { pid: live, start_ms: self + 10000, token: "t", host: HOST, at }, st: { ok: false, reason: "timeout" }, steal: false },
    { name: "live pid, no start_ms", p: { pid: live, token: "t", host: HOST, at }, st: match(self), steal: false },
    { name: "dead pid, other host", p: { pid: dead, start_ms: 1, token: "t", host: `${HOST}-other`, at }, st: match(1), steal: false },
  ];
}
function pmLockSteals(s) {
  const PM = F.mod("hooks/pm-session/pm-lock.js");
  const file = PM.lockPath();
  const stateDir = path.resolve(process.env.WORKFLOW_STATE_DIR);
  if (!path.resolve(file).startsWith(stateDir)) throw new Error(`fixture: pm.lock ${file} is not under the pinned state dir`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s.p));
  try {
    PM.withPmLock(() => true, { waitMs: 100, startTimeOf: () => s.st });
    return true;
  } catch (e) {
    if (e instanceof PM.PmLockBusy) return false;
    throw e;
  } finally {
    fs.rmSync(file, { force: true });
  }
}
function pmLockBehaviourUnchanged() {
  for (const s of pmScenarios()) check(`pm-lock: ${s.name} -> ${s.steal ? "stolen" : "busy"}`, () => eq(pmLockSteals(s), s.steal, "stolen"));
}
function ownerLivenessMatchesPmGone() {
  for (const s of pmScenarios()) {
    check(`ownerLiveness on the PM payload: ${s.name} -> ${s.steal ? "dead" : "not dead"}`, () => {
      const v = OL().ownerLiveness(s.p, { startTimeOf: () => s.st, budgetMs: 1000 });
      eq(v === "dead", s.steal, `dead (verdict ${v})`);
    });
  }
}

// --- ownerRecord ---
const toMs = (v) => (typeof v === "number" ? v : Date.parse(v));
function ownerRecordFields() {
  const before = Date.now();
  let r = {};
  check("ownerRecord: callable with {timeoutSeconds}", () => { r = OL().ownerRecord({ timeoutSeconds: 60 }) || {}; });
  check("ownerRecord: pid, host and platform are this process's", () => eq([r.pid, r.host, r.platform], [process.pid, HOST, process.platform], "[pid, host, platform]"));
  check("ownerRecord: start_ms and uptime_ms are numbers near this process's", () => {
    if (!Number.isFinite(r.start_ms)) return `start_ms=${F.show(r.start_ms)}`;
    const up = os.uptime() * 1000;
    return Number.isFinite(r.uptime_ms) && Math.abs(r.uptime_ms - up) < 10000 ? null : `uptime_ms=${F.show(r.uptime_ms)} os=${up}`;
  });
  check("ownerRecord: at is now and deadline_at is at + timeout + 600 s", () => {
    const at = toMs(r.at);
    const dl = toMs(r.deadline_at);
    if (!Number.isFinite(at) || Math.abs(at - before) > 10000) return `at=${F.show(r.at)}`;
    return Number.isFinite(dl) && Math.abs(dl - at - 660000) <= 2000 ? null : `deadline_at - at = ${dl - at} ms`;
  });
  for (const [t, want] of [[0, 720], [21601, 720], [-5, 720], [undefined, 720], [21600, 22200], [1, 601]]) {
    check(`ownerRecord: timeoutSeconds ${F.show(t)} -> deadline ${want} s after at`, () => {
      const o = OL().ownerRecord({ timeoutSeconds: t });
      const d = toMs(o.deadline_at) - toMs(o.at);
      return Math.abs(d - want * 1000) <= 2000 ? null : `deadline_at - at = ${d} ms`;
    });
  }
}

caseBegin("alive-when-start-time-matches", "hooks/lib/owner-liveness.js");
test("alive-when-start-time-matches", () => noNewFailures(fails, aliveWhenStartMatches));
caseEnd();

caseBegin("start-time-timeout-is-unknown", "hooks/lib/owner-liveness.js");
test("start-time-timeout-is-unknown", () => noNewFailures(fails, timeoutIsUnknown));
caseEnd();

caseBegin("budget-bounds-the-probe", "hooks/lib/owner-liveness.js");
test("budget-bounds-the-probe", () => noNewFailures(fails, budgetBoundsTheProbe));
caseEnd();

caseBegin("reboot-is-dead-without-spawn", "hooks/lib/owner-liveness.js");
test("reboot-is-dead-without-spawn", () => noNewFailures(fails, rebootIsDeadWithoutSpawn));
caseEnd();

caseBegin("pid-reuse-is-dead", "hooks/lib/owner-liveness.js");
test("pid-reuse-is-dead", () => noNewFailures(fails, pidReuseIsDead));
caseEnd();

caseBegin("foreign-or-missing-owner-is-unknown", "hooks/lib/owner-liveness.js");
test("foreign-or-missing-owner-is-unknown", () => noNewFailures(fails, foreignOrMissingOwnerIsUnknown));
caseEnd();

caseBegin("expired-live-owner-is-unknown", "hooks/lib/owner-liveness.js");
test("expired-live-owner-is-unknown", () => noNewFailures(fails, expiredLiveIsUnknown));
caseEnd();

caseBegin("signal-errors-esrch-dead-eperm-alive", "hooks/lib/owner-liveness.js");
test("signal-errors-esrch-dead-eperm-alive", () => noNewFailures(fails, signalErrors));
caseEnd();

caseBegin("owner-liveness-matches-pm-gone", "hooks/lib/owner-liveness.js");
test("owner-liveness-matches-pm-gone", () => noNewFailures(fails, ownerLivenessMatchesPmGone));
caseEnd();

caseBegin("owner-record-fields-and-deadline", "hooks/lib/owner-liveness.js");
test("owner-record-fields-and-deadline", () => noNewFailures(fails, ownerRecordFields));
caseEnd();

caseBegin("pm-lock-behaviour-unchanged", "hooks/pm-session/pm-lock.js");
test("pm-lock-behaviour-unchanged", () => noNewFailures(fails, pmLockBehaviourUnchanged));
caseEnd();
