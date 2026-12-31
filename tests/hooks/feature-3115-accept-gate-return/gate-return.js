"use strict";
// Tests: hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline, commit-gate, accept-sentinel, scope:issue-specific, issue-3115
// #3115: the way back from a commit-gate refusal is a rerun of the named tests alone, and an accept
// record the gate cannot read refuses the commit without closing that way.
// The case markers sit in the dispatcher (feature-3115-accept-gate-return.js).

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ test, X, K }) => {
  const { C } = K;
  const groups = {};
  const passes = (s, label) => { const g = X.gate(s.sid, s.dir, false); assert.strictEqual(g.blocked, false, `${label}: ${g.reason}`); };
  const refused = (s, label) => { const g = X.gate(s.sid, s.dir, false); assert.strictEqual(g.blocked, true, `${label}: refused`); return g.reason; };
  // waysBack - the refusal must lead through a partial run (test_args), the judgment, then the user's accept.
  // stale: the test the refusal knows, given as the value of test_args; an empty test_args is a full run.
  const waysBack = (reason, stale) => {
    const value = stale ? new RegExp(`test_args[^A-Za-z0-9]*${stale.replace(/[.]/g, "\\.")}`) : /test_args/;
    assert.doesNotMatch(reason, /test_args[^A-Za-z0-9]*\[\s*\]/, "test_args is not empty");
    for (const [what, re] of [[`a run limited by test_args${stale ? ` to ${stale}` : ""}`, value],["the judgment", /run-tests-baseline/], ["the user's accept", /RUN_TESTS_UNRUNNABLE_ACCEPTED/]]) {
      assert.match(reason, re, `the refusal names ${what}`);
    }
  };
  // mixed(label) - T_IN accepted by the user, T_OUT auto-accepted, in one run.
  const mixed = (label) => {
    const s = K.session(label);
    s.run([X.T_IN, X.T_OUT], { fail: [X.T_IN, X.T_OUT], exits: { [X.T_IN]: 1, [X.T_OUT]: 1 } });
    K.classify(s, [K.KINDS.block.spec, K.KINDS.auto.spec]);
    K.userAccept(s);
    return s;
  };

  groups.blockRowLost = () => test("the block row is gone and an auto row is left: the commit is refused", () => {
    const s = mixed("gate-no-block");
    passes(s, "control");
    const v = X.rt(s.sid).failure_accepts;
    assert.deepStrictEqual((Array.isArray(v) ? v : []).map((e) => e.kind).sort(), ["auto", "block"], "both accepts are recorded");
    K.annotate(s, "failure_accepts", v.filter((e) => e.kind !== "block"));
    assert.strictEqual(X.rt(s.sid).completion_basis, X.BLOCK_BASIS, "fixture: the basis still says block");
    waysBack(refused(s, "no block row behind a block basis"));
  });

  groups.staleBinding = () => test("a changed target is refused by name; rerunning that test alone, judged and accepted again, commits", () => {
    const s = mixed("gate-back");
    passes(s, "control before the change");
    X.commit(s.dir, "in v3", { "lib/in.js": "module.exports = 11;\n" });
    const reason = refused(s, "target changed");
    assert.ok(reason.includes(X.T_IN), `the refusal names the stale test: ${reason}`);
    assert.ok(!reason.includes(X.T_OUT), `and no test whose binding still holds: ${reason}`);
    waysBack(reason, X.T_IN);
    s.run([X.T_IN], K.failRes(X.T_IN));
    K.pendingOn(s, [X.T_IN], "only the rerun test is open");
    assert.strictEqual(K.classify(s, [K.KINDS.block.spec]).rc, 1, "the digest moved, so the user is asked again");
    K.userAccept(s);
    assert.strictEqual(X.rt(s.sid).status, "complete");
    passes(s, "after the new accept");
  });

  // suggested(reason) - the list the refusal gives as test_args, null when it gives none.
  const suggested = (reason) => {
    const m = /test_args[^A-Za-z0-9[]*(\[[^\]]*\])/.exec(reason);
    return m === null ? null : JSON.parse(m[1]);
  };
  groups.deletedTest = () => {
    test("one stale test is deleted: test_args names the other alone, and following it commits", () => {
      const s = mixed("gate-one-gone");
      passes(s, "control");
      X.commit(s.dir, "both targets changed", { "lib/in.js": "module.exports = 11;\n", "lib/out.js": "module.exports = 22;\n" });
      assert.deepStrictEqual(suggested(refused(s, "control: both files exist")).sort(), [X.T_IN, X.T_OUT]);
      fs.rmSync(path.join(s.dir, X.T_IN));
      const args = suggested(refused(s, "T_IN deleted"));
      assert.deepStrictEqual(args, [X.T_OUT]);
      s.run(args, { pass: args });
      assert.deepStrictEqual([X.rt(s.sid).status, K.acceptsOf(s, X.T_IN)], ["complete", []], "the accept of the deleted test ended");
      passes(s, "after the suggested run");
    });
    test("every stale test is deleted: no path is suggested, and a run of any existing test commits", () => {
      const s = K.accepted("block", "gate-all-gone");
      passes(s, "control");
      fs.rmSync(path.join(s.dir, s.path));
      const reason = refused(s, "deleted");
      assert.match(reason, /test_args/);
      assert.strictEqual(suggested(reason), null, reason);
      s.run([C], { pass: [C] });
      assert.deepStrictEqual([X.rt(s.sid).status, K.acceptsOf(s, s.path)], ["complete", []], "the accept ended");
      passes(s, "after the run");
    });
  };

  groups.unreadable = () => {
    const mangle = {
      "not a list": () => "garbage",
      "one broken entry next to a good one": (v) => v.concat([{ path: C }]),
      "no block row": () => [],
    };
    for (const [label, fn] of Object.entries(mangle)) {
      test(`failure_accepts is unreadable (${label}): the commit is refused, a partial run and a new accept return`, () => {
        const s = K.accepted("block", "gate-bad");
        passes(s, "control");
        const v = X.rt(s.sid).failure_accepts;
        assert.ok(Array.isArray(v) && v.length === 1, `an accept is recorded: ${JSON.stringify(v)}`);
        K.annotate(s, "failure_accepts", fn(v));
        waysBack(refused(s, label));
        s.run([C], { pass: [C] });
        K.pendingOn(s, [s.path], "the failure is unaccepted again");
        K.classify(s, [K.KINDS.block.spec]);
        K.userAccept(s);
        assert.strictEqual(X.rt(s.sid).status, "complete");
        passes(s, "after the new accept");
      });
    }
  };
  return groups;
};
