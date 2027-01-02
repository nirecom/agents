"use strict";
// Tests: bin/lib/cron-jobs/reconcile.js, bin/lib/cron-jobs/scheduler.js, bin/lib/cron-jobs/timers.js
// Tags: TL2, scope:issue-specific, cron-jobs, issue-3383, reconcile, scheduler, timer, marker, lock, uninstall
// TL3 gap (what this test does NOT catch):
// - whether Task Scheduler, launchd, systemd and crontab behave as the fake scheduler does
// - whether the process that deletes or re-registers its own timer is stopped by the OS
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("./feature-3383-reconcile/fixture");
const { LIMIT, reconcile, start, recordKept } = require("./feature-3383-reconcile/support");
const converge = require("./feature-3383-reconcile/converge-cases");
const gates = require("./feature-3383-reconcile/gate-cases");
const scheduler = require("./feature-3383-reconcile/scheduler-cases");

caseBegin("reconcile converges once and then writes nothing", "bin/lib/cron-jobs/reconcile.js");
test("no timer: registers one new name, writes the marker, and the second run changes nothing", LIMIT, async () => {
  start([]);
  assert.strictEqual((await reconcile({ from: "installer" })).code, 0);
  const [made] = F.timers();
  assert.deepStrictEqual([F.timers().length, F.NEW_NAMES.includes(made.name), made.times, made.command], [1, true, F.TIMES, F.COMMAND]);
  const m = F.readJson(F.MARKER);
  assert.deepStrictEqual([m.v, m.name, m.times, m.node, m.bash, m.root], [1, made.name, F.TIMES, ...["node", "bash", "root"].map((k) => F.COMMAND[k])]);
  F.seedTimers(...F.timers());
  const before = fs.readFileSync(F.MARKER, "utf8");
  assert.strictEqual((await reconcile({ from: "session" })).code, 0);
  assert.deepStrictEqual(F.calls(), [], "an unchanged state called the scheduler");
  assert.strictEqual(fs.readFileSync(F.MARKER, "utf8"), before);
  recordKept("converged");
});
for (const [label, timers, old] of [["a first marker", [], null], ["a stale marker", [F.timer("cron-jobs", F.STALE)], F.marker("cron-jobs", F.STALE)]]) {
  test(`${label} is written with v 1 and the time of this run as ts`, LIMIT, async () => {
    start(timers, old);
    const now = "2026-12-20T04:05:06.789Z";
    assert.strictEqual((await reconcile({ from: "installer" }, { now: new Date(now) })).code, 0);
    const m = F.readJson(F.MARKER);
    assert.deepStrictEqual([m.v, m.ts, m.times], [1, now, F.TIMES], label);
  });
}
caseEnd();

caseBegin("a difference in any wanted field re-registers", "bin/lib/cron-jobs/reconcile.js");
converge.differenceCases();
caseEnd();

caseBegin("a stop after any stage is finished by the next run", "bin/lib/cron-jobs/reconcile.js");
converge.stageCases();
caseEnd();

caseBegin("the same name in two schedulers", "bin/lib/cron-jobs/reconcile.js");
converge.twoSchedulerCases();
caseEnd();

caseBegin("launchd sides where one is kept", "bin/lib/cron-jobs/reconcile.js");
converge.sideCases();
caseEnd();

caseBegin("launchd with both sides loaded and neither wanted", "bin/lib/cron-jobs/reconcile.js");
converge.bothSidesCases();
caseEnd();

caseBegin("runner reflects a moved host and a changed schedule", "bin/lib/cron-jobs/reconcile.js");
gates.ownRunnerCases();
caseEnd();

caseBegin("another live runner is left to apply the change", "bin/lib/cron-jobs/reconcile.js");
gates.otherRunnerCases();
caseEnd();

caseBegin("a decision or a list that forbids a change", "bin/lib/cron-jobs/reconcile.js");
gates.forbiddenCases();
caseEnd();

caseBegin("a failed registration and the uninstalled mark", "bin/lib/cron-jobs/reconcile.js");
gates.failedRegisterCases();
caseEnd();

caseBegin("which uninstalled mark the installer lifts", "bin/lib/cron-jobs/reconcile.js");
gates.markCases();
caseEnd();

caseBegin("a new name disabled by hand", "bin/lib/cron-jobs/reconcile.js");
gates.disabledCases();
caseEnd();

caseBegin("scheduler list parsing", "bin/lib/cron-jobs/scheduler.js");
scheduler.listCases();
caseEnd();

caseBegin("scheduler register and release results", "bin/lib/cron-jobs/scheduler.js");
scheduler.changeCases();
caseEnd();
