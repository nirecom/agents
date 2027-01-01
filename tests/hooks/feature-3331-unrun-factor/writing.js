"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, hooks, run-tests, run-parts, scope:issue-specific, issue-3331
// #3331: what writing the unrun tests leaves in run_tests. No case markers here: the entry holds them.

const assert = require("node:assert");

module.exports = ({ test, U, D, R }) => {
  const { F } = U;
  const { A, B, C } = D;
  const groups = {};

  groups.form = () => {
    test("the first record holds the step open with one element and one factor per test", () => {
      const r = R.route("dispatch");
      const id = U.record(r, [A, B]);
      const e = U.entry(r);
      assert.strictEqual(e.status, "pending");
      assert.strictEqual(e.run_parts.length, 1, "no run is invented beside it");
      const { id: storedId, seq, root, tests, kind } = e.run_parts[0];
      assert.deepStrictEqual([kind, storedId, seq, root, tests.slice().sort()], ["unrun", id, 1, r.cwd, [A, B]]);
      assert.deepStrictEqual(e.run_parts_open.map(({ kind: k, seq: s, path }) => ({ kind: k, seq: s, path })),
        [A, B].map((path) => ({ kind: "unrun", seq: 1, path })));
    });
    test("its seq follows the runs, and the next run follows it", () => {
      const r = R.route("dispatch");
      r.run([C], { fail: [C] });
      U.record(r, [A]);
      assert.deepStrictEqual([U.runs(r).map((e) => e.seq), U.elements(r).map((e) => e.seq)], [[1], [2]]);
      r.run([B], { pass: [B] });
      assert.strictEqual(U.runs(r).at(-1).seq, 3);
    });
    test("rerun-list prints the unrun tests beside the failed ones", () => {
      const r = R.route("dispatch");
      r.run([C], { fail: [C] });
      U.record(r, [A, B]);
      const got = U.rerunList(r);
      assert.deepStrictEqual([got.exit, got.tests.slice().sort()], [0, [A, B, C]]);
    });
  };

  groups.modes = () => {
    for (const [mode, want] of [["replace", [B, C]], ["add", [A, B, C]]]) {
      test(`${mode} over an earlier record leaves ${want.length} tests in one element with a new id`, () => {
        const r = R.route("dispatch");
        const first = U.record(r, [A, B]);
        const second = U.record(r, [B, C], mode);
        U.left(r, want, mode);
        assert.notStrictEqual(second, first);
        assert.strictEqual(U.elements(r)[0].id, second);
      });
    }
    test("neither mode touches an open failure", () => {
      for (const mode of ["replace", "add"]) {
        const r = R.route("dispatch");
        r.run([C], { fail: [C], exits: { [C]: 3 } });
        U.record(r, [A], mode);
        const e = U.entry(r);
        assert.deepStrictEqual([e.failing_tests, e.failing_test_exits], [[C], { [C]: 3 }], mode);
        r.run([A], { pass: [A] });
        assert.deepStrictEqual([U.entry(r).status, U.failing(r)], ["pending", [C]], `${mode}: the failure outlives the unrun test`);
      }
    });
  };

  groups.reopen = () => {
    test("a complete run_tests is reopened and keeps no claim of the earlier run", () => {
      const r = R.route("dispatch");
      r.run([C], { pass: [C] });
      F.seed(r.sid, [F.note("baseline_note", "fixture"), F.note("completion_basis", "baseline-preexisting")]);
      assert.strictEqual(U.entry(r).status, "complete", "fixture: complete");
      U.record(r, [A]);
      const e = U.entry(r);
      assert.deepStrictEqual([e.status, e.run_outcome ?? null, e.completion_basis ?? null, e.baseline_note ?? null], ["pending", null, null, null]);
      assert.strictEqual(U.runs(r).length, 1, "the earlier run stays in the window");
      r.run([A], { pass: [A] });
      assert.strictEqual(U.entry(r).status, "complete", "the unrun test was all that was missing");
    });
  };

  groups.pending = () => {
    test("a pending run_tests keeps where its result came from, its verdict and its classification", () => {
      const r = R.route("dispatch");
      r.run([C], { fail: [C] });
      F.seed(r.sid, [F.note("baseline_classification", { base: null, head: "h", seq: 1, entries: [] })]);
      const KEYS = ["status", "outcome_source", "run_outcome", "baseline_classification", "last_run_failed", "failing_tests"];
      const pick = (e) => Object.fromEntries(KEYS.map((k) => [k, e[k] ?? null]));
      const before = pick(U.entry(r));
      assert.ok(before.outcome_source && before.run_outcome, "fixture: the run left a source and a verdict");
      U.record(r, [A]);
      assert.deepStrictEqual(pick(U.entry(r)), before);
      F.hook(r.sid, "git status", 0, "");
      U.left(r, [A], "after an unrelated Bash call");
      assert.deepStrictEqual(U.failing(r), [C], "after an unrelated Bash call");
    });
  };

  // An entry from before run_parts: the failure lives only in failing_tests.
  groups.withoutParts = () => {
    test("a failure recorded without run_parts stays open beside the unrun test", () => {
      const r = R.route("dispatch");
      F.seed(r.sid, [F.status("run_tests", "pending"), F.note("last_run_failed", true), F.note("run_outcome", "fail"),
        F.note("failing_tests", [C]), F.note("failing_test_exits", { [C]: 1 }), F.note("hit_count", 0), F.note("unrunnable_count", 0)]);
      U.record(r, [A]);
      U.left(r, [A], "after the record");
      assert.deepStrictEqual(U.failing(r), [C]);
      r.run([A], { pass: [A] });
      assert.deepStrictEqual([U.entry(r).status, U.failing(r)], ["pending", [C]], "the unrun test alone completes nothing");
      r.run([C], { pass: [C] });
      assert.deepStrictEqual([U.entry(r).status, U.failing(r)], ["complete", []]);
    });
  };
  return groups;
};
