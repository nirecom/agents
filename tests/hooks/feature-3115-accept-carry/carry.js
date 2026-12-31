"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, run-tests, run-parts, baseline, accept-sentinel, scope:issue-specific, issue-3115
// #3115: an accept stays with the test it was given for. An unrelated run leaves it, its own test's
// next result re-opens or ends it, and a record that cannot be read never counts as an accept.
// The case markers sit in the dispatcher (feature-3115-accept-carry.js).

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ test, X, K }) => {
  const { C } = K;
  const groups = {};

  groups.unrelatedPass = () => {
    for (const kind of Object.keys(K.KINDS)) {
      test(`${kind}: an unrelated pass keeps complete, the basis and the disclosure`, () => {
        const s = K.accepted(kind, `keep-${kind}`);
        K.kept(s, () => s.run([C], { pass: [C] }), "after an unrelated pass");
      });
    }
    test("block and auto accepted in one run: both survive an unrelated pass", () => {
      const s = K.session("keep-mixed");
      s.run([X.T_IN, X.T_OUT], { fail: [X.T_IN, X.T_OUT], exits: { [X.T_IN]: 1, [X.T_OUT]: 1 } });
      K.classify(s, [K.KINDS.block.spec, K.KINDS.auto.spec]);
      K.userAccept(s);
      assert.strictEqual(X.rt(s.sid).completion_basis, X.BLOCK_BASIS, "fixture: accepted");
      const lines = () => {
        const all = String(K.note(s)).split("\n").filter((l) => l.includes("Unverified tests:"));
        return [all.length, all.filter((l) => /accepted by the user/.test(l)).length, all.filter((l) => /auto-accepted/.test(l)).length];
      };
      assert.deepStrictEqual(lines(), [2, 1, 1], "before: one line for the block accept, one for the auto accept");
      K.kept(s, () => s.run([C], { pass: [C] }), "after an unrelated pass");
      assert.deepStrictEqual(lines(), [2, 1, 1], "after: the same two lines, none doubled");
    });
  };

  groups.ownResult = () => {
    const both = (p) => ({ fail: [p], pass: [C], exits: { [p]: 1 } });
    for (const [label, kind, args, res] of [
      ["partial run", "block", (p) => [p], K.failRes],
      ["full run", "block", () => [], both],
      ["partial run", "auto", (p) => [p], K.failRes],
    ]) {
      test(`${kind}: the test fails again in a ${label}: its failure is open again, the old accept only a record to compare`, () => {
        const s = K.accepted(kind, `again-${kind}`);
        s.run(args(s.path), res(s.path));
        K.pendingOn(s, [s.path], "failed again");
        assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.state), ["recheck"], "the accept waits for a re-check");
      });
    }
    for (const [label, args] of [["partial", (p) => [p]], ["full", () => []]]) {
      test(`the test passes in a ${label} run: the accept ends with the failure`, () => {
        const s = K.accepted("block", `own-pass-${label}`);
        assert.strictEqual(K.acceptsOf(s, s.path).length, 1, "an accept is recorded for the path");
        s.run(args(s.path), { pass: [s.path] });
        assert.deepStrictEqual(K.verdict(s), ["complete", null, null], "complete by proof, nothing to disclose");
        assert.strictEqual(K.acceptsOf(s, s.path).length, 0, "no accept is left");
        s.run([s.path], K.failRes(s.path));
        K.pendingOn(s, [s.path], "a later failure is not covered by the ended accept");
      });
    }
    test("the test file was deleted: the accept ends with the failure", () => {
      const s = K.accepted("block", "own-deleted");
      assert.strictEqual(K.acceptsOf(s, s.path).length, 1, "an accept is recorded for the path");
      fs.rmSync(path.join(s.dir, s.path));
      s.run([C], { pass: [C] });
      assert.deepStrictEqual(K.verdict(s), ["complete", null, null], "complete, nothing to disclose");
      assert.strictEqual(K.acceptsOf(s, s.path).length, 0, "no accept is left");
    });
  };

  groups.skipped = () => test("the accepted test is only skipped in a later run: the accept stays", () => {
    const s = K.accepted("block", "skip");
    K.kept(s, () => s.run([s.path, C], { skip: [s.path], pass: [C] }), "after SKIP of the accepted test");
  });

  groups.restored = () => test("a full run fails the accepted test the same way: restored without a question, then kept", () => {
    const s = K.accepted("block", "restore");
    const before = K.verdict(s);
    s.run([], { fail: [s.path], pass: [C], exits: { [s.path]: 1 } });
    K.pendingOn(s, [s.path], "the full run re-opens the failure");
    const r = K.classify(s, [K.KINDS.block.spec]);
    assert.strictEqual(r.rc, 0, `record restores the accept: ${r.err}`);
    assert.deepStrictEqual(K.verdict(s), before, "restored with its basis and disclosure");
    K.kept(s, () => s.run([C], { pass: [C] }), "the restored accept reaches past the full run");
  });

  groups.changed = () => test("a full run fails the accepted test with another exit code only: judged as a new failure", () => {
    const s = K.accepted("block", "changed-full");
    assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.exit), [1], "fixture: accepted with exit 1");
    s.run([], { fail: [s.path], pass: [C], exits: { [s.path]: 3 } });
    assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.state), ["recheck"], "the accept waits for the comparison");
    const r = K.classify(s, [K.KINDS.block.spec]);
    assert.strictEqual(r.rc, 1, `record asks again: ${r.err}`);
    assert.deepStrictEqual(K.acceptsOf(s, s.path), [], "the old accept is gone");
    K.pendingOn(s, [s.path], "the changed failure is open");
  });

  groups.unreadable = () => {
    const mangle = {
      "not a list": () => "garbage",
      "an entry that is no object": () => ["x"],
      "an unknown kind": (v) => v.map((e) => Object.assign({}, e, { kind: "nonsense" })),
      "an entry without at_part": (v) => v.map((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "at_part"))),
    };
    for (const [label, fn] of Object.entries(mangle)) {
      test(`the accept record is unreadable (${label}): the failure is open again on the next run`, () => {
        const s = K.accepted("block", "bad");
        const v = X.rt(s.sid).failure_accepts;
        assert.ok(Array.isArray(v) && v.length === 1, `an accept is recorded: ${JSON.stringify(v)}`);
        K.annotate(s, "failure_accepts", fn(v));
        s.run([C], { pass: [C] });
        K.pendingOn(s, [s.path], label);
      });
    }
  };

  groups.reset = () => test("RESET_FROM_run_tests clears the accepts and every open factor", () => {
    const s = K.session("reset");
    const KEYS = ["failure_accepts", "run_parts_open", "unrunnable_tests"];
    const values = () => KEYS.map((k) => { const v = X.rt(s.sid)[k]; return Array.isArray(v) ? v.length : 0; });
    s.run([X.T_OUT, X.T_IN], { fail: [X.T_OUT], unrun: [{ path: X.T_IN, missing: K.RUNTIME }], exits: { [X.T_OUT]: 1 } });
    K.classify(s, [K.KINDS.auto.spec]);
    assert.ok(values().every((n) => n > 0), `before the reset all three hold something: ${JSON.stringify(values())}`);
    X.F.append(s.sid, X.F.resetEvents("run_tests", "fixture reset"));
    assert.deepStrictEqual(values(), [0, 0, 0], "cleared");
    s.run([C], { pass: [C] });
    assert.deepStrictEqual([K.failing(s), K.acceptsOf(s, X.T_OUT)], [[], []], "nothing from before the reset comes back");
  });

  return groups;
};
