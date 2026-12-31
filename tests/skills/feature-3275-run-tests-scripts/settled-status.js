"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/settle.js
// Tags: TL2, run-tests, run-line, unrunnable, dispatch-outcome, accept-sentinel, scope:issue-specific, issue-3115
// #3115: an earlier accept can complete run_tests on an unrunnable or skip result, so the pending sentinel
// is not printed while the step is complete or its verdict waits for a dispatch no Bash call has taken in.
const assert = require("node:assert");

const PENDING = 'RUN=echo "<<WORKFLOW_MARK_STEP_run_tests_pending>>"';
const STILL_CURRENT = "When run_tests is still the current step";

module.exports = function settledCases({ test, at, linesOf, X, K }) {
  const { C } = K;

  const settle = (status, sid) => at("dispatched", "settle", status, X.TMP, { sid });
  const runLines = (status, sid) => linesOf(settle(status, sid), "RUN");
  const complete = (label) => {
    const s = K.session(label);
    s.run([C], { pass: [C] });
    assert.strictEqual(X.rt(s.sid).status, "complete", "fixture: complete");
    return s;
  };
  const held = (label) => {
    const s = K.session(label);
    s.run([X.T_IN], K.unrunRes(X.T_IN));
    assert.strictEqual(X.rt(s.sid).status, "pending", "fixture: pending");
    return s;
  };
  // settledFirst(out) - next-step is the only command, and its answer decides whether the rest applies.
  const settledFirst = (out) => {
    assert.deepStrictEqual(linesOf(out, "ACTION"), ["ACTION=run"], out);
    const lines = linesOf(out, "RUN");
    assert.strictEqual(lines.length, 1, out);
    assert.match(lines[0], /bin\/workflow\/next-step" --next$/);
    assert.ok(!out.includes(PENDING), out);
    assert.match(out, /follow its ACTION, skip the lines below, and neither mark run_tests pending nor ask for the accept again/);
    const later = out.indexOf(STILL_CURRENT);
    assert.ok(out.indexOf(lines[0]) < later && later < out.indexOf("Show the user summary"), out);
  };
  const pendingFirst = (out) => {
    assert.deepStrictEqual(linesOf(out, "RUN"), [PENDING], out);
    assert.ok(!out.includes(STILL_CURRENT), out);
  };

  for (const status of ["unrunnable", "skip"]) {
    test(`${status}: run_tests is complete: no RUN line takes that away`, () => {
      const s = complete(`settled-${status}`);
      settledFirst(settle(status, s.sid));
      assert.strictEqual(X.rt(s.sid).status, "complete", "the driver leaves the step as it was");
    });
    test(`${status}: run_tests is pending or has no state: the pending sentinel is printed`, () => {
      pendingFirst(settle(status, held(`held-${status}`).sid));
      pendingFirst(settle(status, `sid-3115-no-state-${status}`));
    });
    test(`${status}: a dispatch is not taken in yet: no pending sentinel until its verdict is recorded`, () => {
      const s = held(`undigested-${status}`);
      const stem = K.O.placeOutcome(s.sid, { seq: s.nextSeq(), cwd: s.dir, testArgs: [C], status: "skip", exitCode: 77, contract: { skip: 1 }, skipped: [C] });
      settledFirst(settle(status, s.sid));
      assert.ok(!K.O.isIngested(s.sid, stem), "the driver itself takes nothing in");
      K.O.hook(s.sid, "git status", 0, "");
      assert.ok(K.O.isIngested(s.sid, stem), "fixture: taken in by the next Bash call");
      pendingFirst(settle(status, s.sid));
    });
  }
  test("fail: the pending sentinel is printed even when run_tests is complete", () => {
    assert.strictEqual(runLines("fail", complete("settled-fail").sid)[0], PENDING);
  });
};
