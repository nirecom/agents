"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js
// Tags: TL2, hooks, run-tests, run-parts, late-dispatch, scope:issue-specific, issue-3331
// #3331: which run closes an unrun test. No case markers here: the entry holds them.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ test, U, D, R }) => {
  const { F } = U;
  const { A, B, C } = D;
  const groups = {};

  // One row per kind of run. unrun: what is left of [A, B]; status and failing: the verdict after it.
  const ROWS = [
    ["a pass of one of them", { args: [A], res: { pass: [A] }, unrun: [B], status: "pending", failing: [] }],
    ["a pass of both", { args: [A, B], res: { pass: [A, B] }, unrun: [], status: "complete", failing: [] }],
    ["a pass of another test", { args: [C], res: { pass: [C] }, unrun: [A, B], status: "pending", failing: [] }],
    ["a failure: it was run, and is a failure now", { args: [A, B], res: { pass: [B], fail: [A] }, unrun: [], status: "pending", failing: [A] }],
    ["UNRUNNABLE: a run dealt with it, and the shortage is open now",
      { args: [A, B], res: { pass: [B], unrun: [{ path: A, missing: "uv" }] }, unrun: [], status: "pending", failing: [], shortage: [A] }],
    ["a skip", { args: [A, B], res: { pass: [B], skip: [A] }, unrun: [], status: "complete", failing: [] }],
    ["a full run", { args: [], res: { pass: [C] }, unrun: [], status: "complete", failing: [] }],
    ["a run whose selection cannot be proven", { args: [A, B, "README.md"], res: { pass: [A, B] }, unrun: [A, B], status: "pending", failing: [] }],
    ["counts that do not cover the selection", { args: [A, B], res: { pass: [A] }, unrun: [A, B], status: "pending", failing: [] }],
    ["a timeout", { args: [A, B], res: { pass: [A], o: { status: "timeout", exitCode: 124 } }, unrun: [A, B], status: "pending", failing: [] }],
  ];
  groups.rows = () => {
    for (const [label, w] of ROWS) {
      test(`${label} leaves ${w.unrun.length} of 2 unrun tests`, () => {
        const r = R.route("dispatch");
        U.record(r, [A, B]);
        U.left(r, [A, B], "fixture: both are recorded");
        r.run(w.args, w.res);
        U.left(r, w.unrun, label);
        assert.deepStrictEqual([U.entry(r).status, U.failing(r)], [w.status, w.failing], label);
        assert.deepStrictEqual(U.factors(r, "unrunnable").map((f) => f.path), w.shortage || [], label);
      });
    }
  };

  // The defect #3331 repairs: with nothing recorded, the first green part alone completed the step.
  groups.parts = () => {
    test("the green first part of a split does not complete run_tests, the last one does", () => {
      const r = R.route("dispatch");
      U.record(r, [A, B, C]);
      const seen = [[A], [B], [C]].map((part) => {
        r.run(part, { pass: part });
        return [U.entry(r).status, U.recorded(r)];
      });
      assert.deepStrictEqual(seen, [["pending", [B, C]], ["pending", [C]], ["complete", []]]);
    });
  };

  groups.absent = () => {
    test("a deleted unrun test is closed by the next run of another test", () => {
      const r = R.route("dispatch");
      U.record(r, [A, B]);
      fs.rmSync(path.join(r.cwd, A));
      assert.deepStrictEqual(U.rerunList(r), { exit: 0, tests: [B] }, "a deleted test is not offered for a rerun");
      r.run([B], { pass: [B] });
      U.left(r, [], "after the run of the test that is left");
      assert.strictEqual(U.entry(r).status, "complete");
    });
  };

  groups.skip = () => {
    test("one run skips an unrun test and a failed one: only the unrun one is closed", () => {
      const r = R.route("dispatch");
      r.run([A], { fail: [A] });
      U.record(r, [B], "add");
      r.run([A, B], { skip: [A, B], o: { status: "skip", exitCode: 77 } });
      U.left(r, [], "after the skip");
      assert.deepStrictEqual([U.entry(r).status, U.failing(r)], ["pending", [A]]);
    });
  };

  groups.late = () => {
    // A green late run is not recorded at all; one that failed is recorded as late.
    for (const [label, args, res] of [["green run of the unrun test", [A], { pass: [A] }], ["green full run", [], { pass: [A, B, C] }],
      ["run that passed the unrun test and failed another", [A, B], { pass: [A], fail: [B] }],
      ["full run that failed another test", [], { pass: [A, C], fail: [B] }]]) {
      test(`a late ${label} closes nothing, a rerun does`, () => {
        const r = R.route("dispatch");
        r.run([C], { pass: [C] });
        U.record(r, [A]);
        r.late(1, args, res);
        if (res.fail) assert.strictEqual(U.runs(r).at(-1).late, true, "fixture: the run was recorded as late");
        U.left(r, [A], "after the late run");
        r.run([A].concat(res.fail || []), { pass: [A].concat(res.fail || []) });
        U.left(r, [], "after the rerun");
        assert.strictEqual(U.entry(r).status, "complete");
      });
    }
    test("a run dispatched before an older one was abandoned closes nothing and stays in rerun-list", () => {
      const { writeAbandoned } = require("../../../hooks/workflow-state/dispatch-abandon");
      const r = R.route("dispatch");
      const old = F.placeOutcome(r.sid, R.outcomeArgs(r.cwd, 50, [C], { pass: [C] }));
      fs.rmSync(path.join(F.controlDir(r.sid), `${old}.outcome.json`));
      U.record(r, [A]);
      const part = F.placeOutcome(r.sid, R.outcomeArgs(r.cwd, 60, [A], { pass: [A] }));
      writeAbandoned(F.controlDir(r.sid), old, "test-fixture");
      F.hook(r.sid, "git status", 0, "");
      assert.ok(F.isIngested(r.sid, part), "fixture: the green result was ingested");
      U.left(r, [A], "after the green result");
      assert.deepStrictEqual(U.rerunList(r), { exit: 0, tests: [A] });
      // The fixture dates a dispatch one hour back plus 10 s per seq, so this one lies after the abandon.
      R.place(r.sid, r.cwd, 390, [A], { pass: [A] });
      U.left(r, [], "after the rerun");
      assert.strictEqual(U.entry(r).status, "complete");
    });
  };
  return groups;
};
