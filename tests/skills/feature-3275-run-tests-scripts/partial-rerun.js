"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/settle.js
// Tags: TL2, run-tests, partial-rerun, rerun-list, scope:issue-specific, issue-3115
// #3115: a partial re-run merges with the earlier runs. Every place that asks for one names rerun-list and what
// follows its exit 9 and 11, and each driver call named there is one the driver takes.
const assert = require("node:assert");
const fs = require("node:fs");

module.exports = function partialRerunCases({ test, at, linesOf, X, K }) {
  const LIST = /bin\/workflow\/run-tests-baseline-evidence" rerun-list --session (\S+) prints the open failed, UNRUNNABLE and HIT test paths/;
  const stepWith = (out, re) => {
    const hit = linesOf(out, "STEP").filter((l) => re.test(l));
    assert.strictEqual(hit.length, 1, `one step matches ${re}: ${out}`);
    return hit[0];
  };
  // testsOf(out) -> test_args of the payload that the one printed dispatch command hands over.
  const testsOf = (out) => {
    const m = [...linesOf(out, "RUN"), ...linesOf(out, "RUN_CONTINUE")]
      .map((l) => /worker-dispatch\.js.* (?:"([^"]+\.json)"|(\S+\.json))$/.exec(l)).filter(Boolean);
    assert.strictEqual(m.length, 1, out);
    return JSON.parse(fs.readFileSync(m[0][1] || m[0][2], "utf8")).test_args;
  };

  for (const [name, phase, point, result] of [["a pass", "dispatched", "settle", "pass"], ["baseline exit 1", "settled", "baseline", "1"], ["baseline exit 6", "settled", "baseline", "6"]]) {
    test(`${name}: rerun-list, its exit 9 and its exit 11 each get their step`, () => {
      const sid = `sid-3115-rerun-${point}-${result}`;
      const out = at(phase, point, result, X.TMP, { sid });
      assert.strictEqual(LIST.exec(stepWith(out, LIST))[1], sid);
      assert.match(stepWith(out, /With that list, run/), /--at dispatch .*--input /);
      const nine = stepWith(out, /\bexit 9\b/);
      assert.match(nine, /follow the reset on its stderr once the user approves it, or run every test/);
      assert.match(nine, /--at empty .*--result all$/);
      const eleven = stepWith(out, /\bexit 11\b/);
      assert.match(eleven, /at least one existing test, never an empty list/);
      assert.match(eleven, /--at dispatch .*--input /);
      assert.match(stepWith(out, /merges with the earlier runs/), /closes only what it proves.*A full re-run supersedes every earlier part/);
    });
  }
  test("a pass: rerun-list belongs to a step held by earlier results; every other pending runs the same tests again", () => {
    const out = at("dispatched", "settle", "pass");
    assert.match(stepWith(out, LIST), /^STEP=\d+ When the step stays pending because open results of earlier runs still hold it/);
    const again = stepWith(out, /no-run-evidence/);
    assert.match(again, /stays pending for another reason.*--at dispatch --session \S+$/);
    const steps = linesOf(out, "STEP");
    assert.ok(steps.findIndex((l) => LIST.test(l)) < steps.indexOf(again), out);
  });
  test("the rerun-list the steps name prints the open failed and UNRUNNABLE paths, one per line", () => {
    const s = K.session("rerun-open");
    s.run([X.T_IN, K.C], { ...K.failRes(X.T_IN), ...K.unrunRes(K.C) });
    const open = K.cli(["rerun-list", "--session", s.sid]);
    assert.deepStrictEqual([open.rc, open.out.trim().split("\n").sort()], [0, [K.C, X.T_IN].sort()], open.err);
  });
  test("the driver takes the calls the steps name: the list, and every test after exit 9; an empty list is refused", () => {
    assert.deepStrictEqual(testsOf(at("settled", "dispatch", undefined, undefined, { input: { tests: [X.T_IN] } })), [X.T_IN]);
    assert.strictEqual(testsOf(at("settled", "empty", "all")), undefined, "no test_args is a full run");
    const refused = at("settled", "dispatch", undefined, undefined, { input: { tests: [] } });
    assert.deepStrictEqual([linesOf(refused, "ACTION"), linesOf(refused, "RUN")], [["ACTION=blocked"], []], refused);
  });
};
