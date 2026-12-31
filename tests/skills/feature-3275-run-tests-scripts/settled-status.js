"use strict";
// Tests: skills/run-tests/scripts/next-action.js
// Tags: TL2, run-tests, run-line, unrunnable, dispatch-outcome, accept-sentinel, scope:issue-specific, issue-3115
// #3115: an earlier accept can complete run_tests on an unrunnable or skip result, so the pending sentinel
// is not printed while the step is complete or its verdict waits for a dispatch no Bash call has taken in.
const assert = require("node:assert");

// X, K: the fixture and kit of baseline-remaining.js; a second kit would number its repos over the first one's.
module.exports = function settledCases({ test, na, parse, worktree, pending, X, K }) {
  const { C } = K;

  const runLines = (status, sid) => {
    const r = na(["--status", status, "--session", sid, "--worktree", worktree]);
    assert.strictEqual(r.status, 0, r.stderr);
    return parse(r.stdout).run;
  };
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
  const noSentinel = (lines) => {
    assert.ok(lines.length > 0, "a RUN line is printed");
    assert.deepStrictEqual(lines.filter((l) => l.includes("WORKFLOW_MARK_STEP") || l.includes("--complete")), []);
    assert.match(lines[0], /bin\/workflow\/next-step" --next$/);
  };

  for (const status of ["unrunnable", "skip"]) {
    test(`${status}: run_tests is complete: no RUN line takes that away`, () => {
      noSentinel(runLines(status, complete(`settled-${status}`).sid));
    });
    test(`${status}: run_tests is pending or has no state: the pending sentinel is printed`, () => {
      assert.deepStrictEqual(runLines(status, held(`held-${status}`).sid), [pending]);
      assert.deepStrictEqual(runLines(status, "sid-3115-no-state"), [pending]);
    });
    test(`${status}: a dispatch is not taken in yet: no pending sentinel until its verdict is recorded`, () => {
      const s = held(`undigested-${status}`);
      const stem = K.O.placeOutcome(s.sid, { seq: s.nextSeq(), cwd: s.dir, testArgs: [C], status: "skip", exitCode: 77, contract: { skip: 1 }, skipped: [C] });
      noSentinel(runLines(status, s.sid));
      assert.ok(!K.O.isIngested(s.sid, stem), "the script itself takes nothing in");
      K.O.hook(s.sid, "git status", 0, "");
      assert.ok(K.O.isIngested(s.sid, stem), "fixture: taken in by the next Bash call");
      assert.deepStrictEqual(runLines(status, s.sid), [pending]);
    });
  }
  test("fail: the pending sentinel is printed even when run_tests is complete", () => {
    assert.strictEqual(runLines("fail", complete("settled-fail").sid)[0], pending);
  });
};
