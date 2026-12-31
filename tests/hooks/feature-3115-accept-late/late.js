"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, run-tests, run-parts, late-dispatch, accept-sentinel, scope:issue-specific, issue-3115
// #3115: a late run only adds. It closes nothing, ends no accept, and changes the verdict only by a
// factor no accept covers.
// The case markers sit in the dispatcher (feature-3115-accept-late.js).

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ test, X, K }) => {
  const { C, RUNTIME } = K;
  const groups = {};

  groups.sameMissing = () => test("a late UNRUNNABLE of the accepted path and runtime, recorded after the accept, changes nothing", () => {
    const s = K.accepted("unrunnable", "late-same");
    const accepts = JSON.stringify(K.acceptsOf(s, s.path));
    const at = Math.max(...X.rt(s.sid).run_parts.map((p) => p.seq));
    K.kept(s, () => s.late([s.path], K.unrunRes(s.path)), "after the late run");
    const parts = X.rt(s.sid).run_parts;
    assert.ok(parts.some((p) => p.late === true && p.seq > at), "the late run is recorded as a part after the accepted one");
    assert.strictEqual(JSON.stringify(K.acceptsOf(s, s.path)), accepts, "the accept is unchanged");
    K.kept(s, () => s.run([C], { pass: [C] }), "and an unrelated pass still keeps it");
  });

  groups.otherMissing = () => test("a late UNRUNNABLE of the accepted path with another runtime adds a factor, the accept stays", () => {
    const s = K.accepted("unrunnable", "late-other");
    s.late([s.path], K.unrunRes(s.path, "ruby"));
    assert.strictEqual(X.rt(s.sid).status, "pending");
    assert.deepStrictEqual(structuredClone(X.rt(s.sid).unrunnable_tests), [{ path: s.path, missing: "ruby" }], "only the unaccepted shortage is left");
    assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.missing), [RUNTIME], "the accept is still recorded");
  });

  groups.closesNothing = () => {
    const runs = {
      pass: (s) => s.late([X.T_IN], { pass: [X.T_IN] }),
      skip: (s) => s.late([X.T_IN, C], { skip: [X.T_IN], pass: [C] }),
      "a deleted test file": (s) => { fs.rmSync(path.join(s.dir, X.T_IN)); s.late([C], { pass: [C] }); },
    };
    for (const [label, late] of Object.entries(runs)) {
      test(`a late run (${label}) does not close an open failure`, () => {
        const s = K.session("late-open");
        s.run([X.T_IN], K.failRes(X.T_IN));
        late(s);
        K.pendingOn(s, [X.T_IN], label);
      });
      test(`a late run (${label}) does not end an accept`, () => {
        const s = K.accepted("block", "late-keep");
        const accepts = JSON.stringify(K.acceptsOf(s, s.path));
        assert.notStrictEqual(accepts, "[]", "an accept is recorded");
        K.kept(s, () => late(s), label);
        assert.strictEqual(JSON.stringify(K.acceptsOf(s, s.path)), accepts, "the accept is unchanged");
      });
    }
  };

  groups.failureAdds = () => {
    test("a late failure of another test is added, the accepted one stays accepted", () => {
      const s = K.accepted("block", "late-add");
      s.late([C], K.failRes(C));
      K.pendingOn(s, [C], "only the new failure is open");
      assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.state), ["valid"]);
    });
    test("a late failure of the accepted test re-opens it", () => {
      const s = K.accepted("block", "late-again");
      s.late([s.path], K.failRes(s.path));
      K.pendingOn(s, [s.path], "open again");
      assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.state), ["recheck"]);
    });
  };
  return groups;
};
