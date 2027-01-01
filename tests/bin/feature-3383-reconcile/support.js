"use strict";
// Helpers shared by the *-cases.js files of tests/bin/feature-3383-reconcile.js.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const F = require("./fixture");

const LIMIT = { timeout: 90000 };
const NEW_ONLY = ["cron-jobs:loaded"];
const RECORD = { v: 1, repo: null, state: "record", record: { v: 1, pc: "fixture-pc", pm: { id: "pm-fixture0001", level: "pml1" }, at: "2026-12-01T00:00:00.000Z" }, read_at: "2026-12-01T00:00:00.000Z" };

async function reconcile(args, deps = {}) {
  const { action, scheduler, ...rest } = deps;
  return F.load("bin/lib/cron-jobs/reconcile.js").reconcile({ repoDir: F.REPO, ...args }, {
    scheduler: F.fakeScheduler(scheduler), decideHost: F.decide(action || "run"), processRequests: F.noRequests, changeWaitMs: 2000, ...F.COMMAND, ...rest,
  });
}
function start(timers, markerValue) {
  F.reset();
  F.seedTimers(...timers);
  if (markerValue) F.writeJson(F.MARKER, markerValue);
  F.writeJson(F.LAST_READ, RECORD);
}
const refs = () => spawnSync("git", ["-C", F.REPO, "for-each-ref"], { encoding: "utf8", timeout: 20000 }).stdout;
// The record of the primary host is an axis of its own: no timer change may touch it.
const recordKept = (label) => assert.deepStrictEqual([F.readJson(F.LAST_READ), refs()], [RECORD, ""], `${label}: the shared record changed`);
const markedName = () => (F.readJson(F.MARKER) || {}).name;
const hold = (name) => {
  const got = F.load("hooks/lib/cron-jobs/lock.js").tryAcquire(F.load("hooks/lib/cron-jobs/files.js").lockPath(name));
  assert.ok(got.ok, `fixture: ${name}.lock not taken`);
  return got;
};
const text = (r) => [].concat(r.lines || []).join("\n");

module.exports = { LIMIT, NEW_ONLY, reconcile, start, recordKept, markedName, hold, text };
