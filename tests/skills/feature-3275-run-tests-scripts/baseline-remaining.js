"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/settle.js
// Tags: TL2, run-tests, baseline, accept-sentinel, scope:issue-specific, issue-3115
// #3115: exit 1 covers both "accepted, something else is left" and "not accepted yet". The driver sees no
// stderr, so it prints one step per reading, told apart by the lines the real `record` prints.
const assert = require("node:assert");

module.exports = function remainingCases({ test, at, linesOf, X, K }) {
  const MARKER = "BASELINE_REMAINING:";
  const remaining = (err) => err.split(/\r?\n/).filter((l) => l.startsWith(MARKER));

  // stepsOf(sid) -> the STEP lines of baseline exit 1, which stays blocked with nothing to run.
  const stepsOf = (sid) => {
    const out = at("settled", "baseline", "1", X.TMP, { sid });
    assert.deepStrictEqual([linesOf(out, "ACTION"), linesOf(out, "RUN"), linesOf(out, "RUN_CONTINUE")], [["ACTION=blocked"], [], []], out);
    return linesOf(out, "STEP");
  };
  const only = (steps, re) => {
    const hit = steps.filter((l) => re.test(l));
    assert.strictEqual(hit.length, 1, `one step matches ${re}: ${steps.join("\n")}`);
    return hit[0];
  };
  const WITH = /^STEP=\d+ When its stderr has lines that start with BASELINE_REMAINING:/;
  const WITHOUT = /^STEP=\d+ Without such a line/;
  // judged(label, kind) - a failure of that kind next to an UNRUNNABLE test, classified once; err is what `record` printed.
  const judged = (label, kind) => {
    const s = K.session(label);
    const p = K.KINDS[kind].path;
    s.run([p, K.C], { fail: [p], unrun: [{ path: K.C, missing: K.RUNTIME }], exits: { [p]: 1 } });
    const r = K.classify(s, [K.KINDS[kind].spec]);
    assert.strictEqual(r.rc, 1, r.err);
    return Object.assign(s, { err: r.err });
  };

  test("the accept is recorded and something is left: record prints the marker lines, and their step closes what they name", () => {
    const s = judged("rt-accepted", "auto");
    assert.ok(remaining(s.err).length > 0, `record printed what is left: ${s.err}`);
    const text = only(stepsOf(s.sid), WITH);
    assert.match(text, /accept is already recorded/);
    assert.match(text, /do not run the baseline or ask for that accept again/);
    assert.match(text, /Show those lines verbatim/);
    assert.match(text, /Close each one by its exit, re-run the tests it names/);
    assert.match(text, /stay pending until nothing is left/);
  });
  test("the failure is not accepted: record prints no marker line, and the steps without one wait for the user", () => {
    const s = judged("rt-open", "block");
    assert.deepStrictEqual(remaining(s.err), [], "nothing was accepted");
    const steps = stepsOf(s.sid);
    const text = only(steps, WITHOUT);
    assert.match(text, /show the BASELINE: lines verbatim.*wait for the user/);
    assert.doesNotMatch(text, /already recorded/);
    assert.ok(steps.findIndex((l) => WITH.test(l)) < steps.indexOf(text), "it refers back to the marker step");
  });
  test("the accept is asked for only without a marker line", () => {
    const text = only(stepsOf("sid-3115-ask"), /WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED/);
    assert.match(text, /^STEP=\d+ When stderr has no BASELINE_REMAINING: line and every pending row is a block row/);
  });
};
