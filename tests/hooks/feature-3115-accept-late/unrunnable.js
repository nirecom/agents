"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, run-tests, run-parts, unrunnable, accept-sentinel, scope:issue-specific, issue-3115
// #3115: UNRUNNABLE is kept per test. The same shortage is one entry however often it is seen, and an
// accept follows the test and its missing runtime.
// The case markers sit in the dispatcher (feature-3115-accept-late.js).

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../feature-2688-run-parts/route");

module.exports = ({ test, X, K }) => {
  const { C, RUNTIME } = K;
  const groups = {};
  const left = (s) => structuredClone(X.rt(s.sid).unrunnable_tests);

  groups.once = () => test("the same test UNRUNNABLE twice for the same runtime counts once", () => {
    const s = K.session("twice");
    for (let i = 0; i < 2; i++) s.run([X.T_IN], K.unrunRes(X.T_IN));
    const e = X.rt(s.sid);
    assert.deepStrictEqual([e.status, e.unrunnable_count], ["pending", 1]);
    assert.deepStrictEqual(left(s), [{ path: X.T_IN, missing: RUNTIME }]);
  });

  // The runtime was installed: only a run in which the test itself ran says so.
  // reach(kind, label) - "version": the tree changes before every run, so no two runs share an input_version.
  function reach(kind, label) {
    const s = K.session(label);
    if (kind === "stdout") return R.route("stdout", s.sid);
    const r = Object.assign(s, { A: X.T_IN, B: X.T_OUT });
    if (kind !== "version") return r;
    const plain = s.run;
    const seen = [];
    r.run = (args, res) => {
      fs.writeFileSync(path.join(s.dir, "untracked.txt"), `run ${seen.length}\n`);
      const out = plain(args, res);
      const v = X.rt(s.sid).run_parts.at(-1).input_version;
      assert.ok(typeof v === "string" && v !== "" && !seen.includes(v), `fixture: a new input_version: ${v} after ${seen}`);
      seen.push(v);
      return out;
    };
    return r;
  }
  groups.rerunAfterInstall = () => {
    for (const kind of ["dispatch", "version", "stdout"]) {
      test(`${kind}: another test's pass or a SKIP leaves the UNRUNNABLE; its own run closes it`, () => {
        const r = reach(kind, "installed");
        const holds = (label) => assert.deepStrictEqual([X.rt(r.sid).status, left(r)], ["pending", [{ path: r.A, missing: RUNTIME }]], label);
        r.run([r.A], K.unrunRes(r.A));
        holds("A could not run");
        r.run([r.B], { pass: [r.B] });
        holds("only B passed");
        r.run([r.A, r.B], { pass: [r.B], skip: [r.A] });
        holds("A was selected but skipped");
        r.run([r.A], { pass: [r.A] });
        assert.deepStrictEqual([X.rt(r.sid).status, left(r) || []], ["complete", []], "A ran and passed");
      });
      test(`${kind}: the test runs and fails: the shortage is closed, the failure is open`, () => {
        const r = reach(kind, "installed-fail");
        r.run([r.A], K.unrunRes(r.A));
        r.run([r.A], K.failRes(r.A));
        assert.deepStrictEqual([left(r) || [], X.rt(r.sid).unrunnable_count || 0], [[], 0], "nothing lacks a runtime");
        K.pendingOn(r, [r.A], "A's failure");
      });
    }
  };

  groups.sameShortage = () => {
    for (const [label, args] of [["partial", [X.T_IN]], ["full", []]]) {
      test(`the accepted test lacks the same runtime in a ${label} run: complete stays`, () => {
        const s = K.accepted("unrunnable", `same-${label}`);
        K.kept(s, () => s.run(args, K.unrunRes(s.path)), `after the ${label} run`);
        K.kept(s, () => s.run([C], { pass: [C] }), "and after an unrelated pass");
      });
      test(`the accepted test lacks another runtime in a ${label} run: not covered`, () => {
        const s = K.accepted("unrunnable", `other-${label}`);
        s.run(args, K.unrunRes(s.path, "ruby"));
        assert.strictEqual(X.rt(s.sid).status, "pending");
        assert.deepStrictEqual(left(s), [{ path: s.path, missing: "ruby" }]);
        assert.deepStrictEqual(K.acceptsOf(s, s.path), [], "the old accept ended");
      });
    }
  };

  groups.earlierPart = () => {
    test("an UNRUNNABLE left by an earlier part can be accepted after an unrelated pass", () => {
      const s = K.session("earlier");
      s.run([X.T_IN], K.unrunRes(X.T_IN));
      s.run([C], { pass: [C] });
      assert.strictEqual(X.rt(s.sid).status, "pending", "fixture: still open");
      K.userAccept(s);
      assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", "unrunnable-accepted"]);
      assert.match(String(K.note(s)), new RegExp(RUNTIME), "the disclosure names the runtime");
    });
    test("a missing test file is refused, not accepted", () => {
      const s = K.session("no-file");
      s.run([X.T_IN], K.unrunRes(X.T_IN, "test file"));
      const a = X.accept(s.sid, s.dir);
      assert.notStrictEqual(a.unapplied, "", "refused");
      assert.strictEqual(X.rt(s.sid).status, "pending");
    });
    test("an open failure next to the UNRUNNABLE is not accepted with it", () => {
      const s = K.session("with-failure");
      s.run([X.T_IN], K.unrunRes(X.T_IN));
      s.run([C], K.failRes(C));
      const a = X.accept(s.sid, s.dir);
      assert.notStrictEqual(a.unapplied, "", "refused");
      K.pendingOn(s, [C], "still open");
    });
  };

  // refusedUntouched(s) - the accept is refused and no event is written.
  const refusedUntouched = (s) => {
    const before = X.F.raw(s.sid);
    assert.notStrictEqual(X.accept(s.sid, s.dir).unapplied, "", "refused");
    assert.deepStrictEqual(X.F.raw(s.sid), before, "state unchanged");
  };
  const unnamed = (p) => ({ ...K.unrunRes(p), o: { unrunnableTests: undefined } });
  groups.notAcceptable = () => {
    test("one missing test file next to a missing runtime refuses the whole accept", () => {
      const s = K.session("mixed-no-file");
      s.run([X.T_IN, C], { unrun: [{ path: X.T_IN, missing: RUNTIME }, { path: C, missing: "test file" }] });
      refusedUntouched(s);
    });
    test("a missing test file of an earlier run refuses the accept of a later missing runtime", () => {
      const s = K.session("earlier-no-file");
      s.run([C], K.unrunRes(C, "test file"));
      s.run([X.T_IN], K.unrunRes(X.T_IN));
      refusedUntouched(s);
    });
    test("an unnamed UNRUNNABLE of an earlier run is refused", () => {
      const s = K.session("earlier-unnamed");
      s.run([X.T_IN], unnamed(X.T_IN));
      s.run([C], { pass: [C] });
      assert.strictEqual(X.rt(s.sid).status, "pending", "fixture: still open");
      refusedUntouched(s);
    });
    test("an unnamed UNRUNNABLE of an earlier run is refused although the latest one is acceptable", () => {
      const s = K.session("both-unnamed");
      s.run([X.T_IN], unnamed(X.T_IN));
      s.run([C], unnamed(C));
      refusedUntouched(s);
    });
    test("an unnamed UNRUNNABLE of the latest run is accepted", () => {
      const s = K.session("latest-unnamed");
      s.run([X.T_IN], unnamed(X.T_IN));
      K.userAccept(s);
      assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", "unrunnable-accepted"]);
    });
  };
  return groups;
};
