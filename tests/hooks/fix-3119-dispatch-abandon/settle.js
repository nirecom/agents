"use strict";
// Tests: hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-state/dispatch-abandon.js
// Tags: TL2, hooks, run-tests, dispatch-outcome, fail-closed, scope:issue-specific
// Automatic settlement (#3119): only a dead owner settles an open stem (a live pid whose start
// time differs is a reused pid, so dead); alive, unknown and a timed-out start-time read never do;
// settling alone never completes run_tests.

const fs = require("fs");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const X = require("./kit");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { check, eq } = F;
const { A } = D;

caseBegin("dead-owner-settles-then-path-run-completes", "hooks/workflow-run-tests/dispatch-outcome.js");
function deadOwnerSettlesThenPathRunCompletes() {
  const cwd = D.repo();
  const sid = X.K.session("3119-dead");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "dead" });
  X.K.poke(sid);
  check("dead owner: the open stem gets .abandoned", () => eq(X.abandoned(sid, a), true, "a abandoned"));
  check("dead owner: .abandoned records {at, by}", () => {
    const j = X.readAbandoned(sid, a);
    return typeof j.at === "string" && typeof j.by === "string" && j.by !== "user" ? null : `abandoned=${F.show(j)}`;
  });
  check("dead owner: the settled stem is no longer unsettled", () => eq(X.unsettledStems(sid), [], "unsettled"));
  check("settling alone does not complete run_tests", () => {
    const s = F.runTests(sid).status;
    return s !== "complete" ? null : "run_tests is complete";
  });
  const b = X.place(sid, { seq: 2, cwd, testArgs: [A], contract: { pass: 1 }, afterSettle: true });
  X.K.poke(sid);
  check("a run of the same path dispatched after the settlement is ingested", () => eq(F.isIngested(sid, b), true, "b ingested"));
  check("that green run completes run_tests", () => eq(F.runTests(sid).status, "complete", "status"));
}
caseEnd();

caseBegin("alive-owner-does-not-settle", "hooks/workflow-run-tests/dispatch-outcome.js");
function aliveOwnerDoesNotSettle() {
  const cwd = D.repo();
  const sid = X.K.session("3119-alive");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "alive" });
  X.K.poke(sid);
  check("live owner: no .abandoned is written", () => eq(X.abandoned(sid, a), false, "a abandoned"));
  check("live owner: the stem stays unsettled", () => eq(X.unsettledStems(sid), [a], "unsettled"));
}
caseEnd();

// A live owner on this host inside its deadline must have its start time read; a read that times
// out is unknown, never dead.
caseBegin("start-time-timeout-does-not-settle", "hooks/workflow-run-tests/dispatch-outcome.js");
function startTimeTimeoutDoesNotSettle() {
  const cwd = D.repo();
  const sid = X.K.session("3119-timeout");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "alive" });
  const calls = [];
  const timeout = (pid, opts) => { calls.push(opts || {}); return { ok: false, reason: "timeout" }; };
  check("timeout: applyDispatchOutcome accepts an injected startTimeOf", () => { X.applyInProcess(sid, timeout); });
  check("timeout: the injected startTimeOf is called for the live owner", () => (calls.length >= 1 ? null : "startTimeOf was never called"));
  check("timeout: an unreadable start time writes no .abandoned", () => eq(X.abandoned(sid, a), false, "a abandoned"));
  check("timeout: the stem stays unsettled", () => eq(X.unsettledStems(sid), [a], "unsettled"));
  check("timeout: every start-time read is bounded at 1000 ms", () => {
    if (calls.length === 0) return "startTimeOf was never called";
    const over = calls.filter((o) => !(Number.isFinite(o.timeoutMs) && o.timeoutMs <= 1000));
    return over.length === 0 ? null : `timeoutMs=${F.show(calls.map((o) => o.timeoutMs))}`;
  });
}
caseEnd();

// The recorded pid is alive but started at another time: the pid was reused, the owner is dead,
// and the file route (ingest path) settles the stem.
caseBegin("reused-pid-settles-on-ingest", "hooks/workflow-run-tests/dispatch-outcome.js");
function reusedPidSettlesOnIngest() {
  const cwd = D.repo();
  const sid = X.K.session("3119-reused");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "alive" });
  const startMs = JSON.parse(fs.readFileSync(X.marker(sid, a), "utf8")).start_ms;
  const calls = [];
  const other = (pid, opts) => { calls.push(pid); return { ok: true, ms: startMs + 3600 * 1000 }; };
  check("reused pid: applyDispatchOutcome accepts an injected startTimeOf", () => { X.applyInProcess(sid, other); });
  check("reused pid: the start time of the recorded pid is read", () => eq(calls.includes(process.pid), true, `startTimeOf pids ${F.show(calls)} include ${process.pid}`));
  check("reused pid: the stem gets .abandoned", () => eq(X.abandoned(sid, a), true, "a abandoned"));
  check("reused pid: .abandoned is automatic, not the user's", () => {
    const j = X.readAbandoned(sid, a);
    return typeof j.by === "string" && j.by !== "" && j.by !== "user" ? null : `abandoned=${F.show(j)}`;
  });
  check("reused pid: the stem is no longer unsettled", () => eq(X.unsettledStems(sid), [], "unsettled"));
  check("reused pid: settling does not complete run_tests", () => (F.runTests(sid).status !== "complete" ? null : "run_tests is complete"));
}
caseEnd();

caseBegin("full-run-does-not-settle-owned-marker", "hooks/workflow-run-tests/dispatch-outcome.js");
function fullRunDoesNotSettleOwnedMarker() {
  const cwd = D.repo();
  const sid = X.K.session("3119-full");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "alive" });
  const c = X.place(sid, { seq: 2, cwd, testArgs: [], contract: { pass: 3 } });
  X.K.poke(sid);
  check("full run: the full green outcome is ingested", () => eq(F.isIngested(sid, c), true, "c ingested"));
  check("full run: the older owned marker is neither ingested nor abandoned", () => {
    eq([F.isIngested(sid, a), X.abandoned(sid, a)], [false, false], "[ingested, abandoned]");
  });
  check("full run: run_tests is not complete", () => eq(F.runTests(sid).status, "pending", "status"));
}
caseEnd();

caseBegin("preboot-dispatch-settles-without-spawn", "hooks/workflow-run-tests/dispatch-outcome.js");
function prebootDispatchSettlesWithoutSpawn() {
  const cwd = D.repo();
  const sid = X.K.session("3119-boot");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "preboot" });
  const calls = [];
  const probe = (pid, opts) => { calls.push(pid); return { ok: true, ms: 1 }; };
  check("pre-boot: applyDispatchOutcome accepts an injected startTimeOf", () => { X.applyInProcess(sid, probe); });
  check("pre-boot: a dispatch recorded before this boot is settled", () => eq(X.abandoned(sid, a), true, "a abandoned"));
  check("pre-boot: no start-time probe was spawned", () => eq(calls.length, 0, "startTimeOf calls"));
}
caseEnd();

module.exports = {
  deadOwnerSettlesThenPathRunCompletes, aliveOwnerDoesNotSettle, startTimeTimeoutDoesNotSettle,
  reusedPidSettlesOnIngest, fullRunDoesNotSettleOwnedMarker, prebootDispatchSettlesWithoutSpawn,
};
