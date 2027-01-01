"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, hooks, run-tests, run-parts, fixture, scope:issue-specific, issue-3331
// #3331 kit: the unrun factor is written by the hook's own writer and read back from the state; every
// run around it reaches the state through the real hook. No case markers here.

const assert = require("node:assert");
const F = require("../../lib/run-tests-outcome-fixture");
const Rec = require("../../../hooks/workflow-run-tests/record-run");

const list = (v) => (Array.isArray(v) ? v : []);
const isUnrun = (e) => e.kind === "unrun";

// record(r, tests, mode) - writes the unrun tests of the session; -> the id it returned.
function record(r, tests, mode = "replace") {
  assert.strictEqual(typeof Rec.recordUnrun, "function", "record-run.js exports recordUnrun");
  return Rec.recordUnrun({ sessionId: r.sid, root: r.cwd || r.dir, tests, mode });
}

const entry = (r) => structuredClone(F.runTests(r.sid));
const elements = (r) => list(entry(r).run_parts).filter(isUnrun);
const runs = (r) => list(entry(r).run_parts).filter((e) => !isUnrun(e));
const recorded = (r) => elements(r).flatMap((e) => e.tests).sort();
const factors = (r, kind) => list(entry(r).run_parts_open).filter((f) => f.kind === kind);
const openPaths = (r) => factors(r, "unrun").map((f) => f.path).sort();
const failing = (r) => list(entry(r).failing_tests).slice().sort();
const rerunList = (r) => {
  const got = F.run("bin/workflow/run-tests-baseline-evidence", ["rerun-list", "--session", r.sid]);
  return { exit: got.status, tests: got.stdout.split("\n").filter(Boolean) };
};

// left(r, want, label) - the unrun tests still open, in the element, in the open factors and in the step.
function left(r, want, label) {
  const sorted = want.slice().sort();
  assert.deepStrictEqual([recorded(r), openPaths(r)], [sorted, sorted], `${label}: [element tests, open unrun factors]`);
  assert.strictEqual(elements(r).length, want.length > 0 ? 1 : 0, `${label}: an emptied element is gone`);
  if (want.length > 0) assert.strictEqual(entry(r).status, "pending", `${label}: run_tests waits for them`);
}

module.exports = { F, record, entry, elements, runs, recorded, factors, openPaths, failing, rerunList, left };
