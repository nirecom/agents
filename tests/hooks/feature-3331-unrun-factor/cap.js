"use strict";
// Tests: hooks/workflow-run-tests/part-merge.js
// Tags: TL2, hooks, run-tests, run-parts, scope:issue-specific, issue-3331
// #3331: the window cap counts runs; the unrun element sits outside it. The window is seeded, the runs
// that overflow it go through the hook. No case markers here: the entry holds them.

const assert = require("node:assert");

const CAP = 50;
const name = (i) => `tests/hooks/n${i}.js`;
const names = (from) => Array.from({ length: CAP - from }, (_, i) => name(i + from));

module.exports = ({ test, U, D, R }) => {
  const { F } = U;
  const { A, B } = D;

  const part = (r, seq, p, ok) => ({
    seq, selection: [p], failing: ok ? [] : [p], exits: ok ? {} : { [p]: 1 }, hits: 0, hit_ids: [], hit_summary: [],
    unrunnable: 0, unrunnable_tests: [], input_version: `v${seq}`, passed: ok ? [p] : [], enumerated: true, green: ok, absent: [], root: r.cwd,
  });
  // window(isOpen) -> a session whose window is full; run i failed where isOpen(i).
  function window(isOpen) {
    const r = R.route("dispatch");
    F.writeFiles(r.cwd, Object.fromEntries(names(0).map((p) => [p, "\"use strict\";\n"])));
    const failing = names(0).filter((_, i) => isOpen(i)).sort();
    F.seed(r.sid, [F.status("run_tests", "pending"), F.note("run_outcome", "fail"), F.note("failing_tests", failing),
      F.note("run_parts", names(0).map((p, i) => part(r, i + 1, p, !isOpen(i))))]);
    return r;
  }
  const paths = (r) => U.runs(r).flatMap((e) => e.selection);
  const truncated = (r) => U.entry(r).run_parts.filter((e) => e.truncated === true);

  return { groups: () => {
    test("recording unrun tests over a full window drops no run", () => {
      const r = window(() => true);
      U.record(r, [B]);
      assert.deepStrictEqual([paths(r), truncated(r).length], [names(0), 0]);
      U.left(r, [B], "after the record");
      U.record(r, [A, B]);
      assert.deepStrictEqual([paths(r), truncated(r).length], [names(0), 0], "a second record");
    });
    test("one run too many with closed runs in the window: a closed run leaves, the unrun test stays", () => {
      const r = window((i) => i === 0);
      U.record(r, [B]);
      r.run([A], { pass: [A] });
      assert.deepStrictEqual([U.runs(r).length, truncated(r).length], [CAP, 0]);
      U.left(r, [B], "after the fold");
      assert.deepStrictEqual(U.failing(r), [name(0)], "the open failure keeps its run");
    });
    test("one run too many with every run open: the oldest run leaves and a run carries the mark", () => {
      const r = window(() => true);
      U.record(r, [B]);
      r.run([A], { fail: [A] });
      assert.deepStrictEqual(paths(r), names(1).concat(A));
      assert.deepStrictEqual(truncated(r).map((e) => e.selection), [[A]], "the mark sits on the newest run");
      U.left(r, [B], "after the fold");
    });
  } };
};
