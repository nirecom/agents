"use strict";
// From the worker's status to the settled step: cases of ../feature-3331-drivers-workflow-run-tests.js (No case
// markers: the entry wraps each exported function in caseBegin/caseEnd).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, nextStep, advance, notDone, assertRuns } = require("../feature-3331-drivers-workflow/kit");
const { PENDING } = require("../feature-3331-drivers-workflow/run-tests-kit");

const BASELINE = "bin/run-tests-baseline";

module.exports = function cases(K) {
  const { W, call, stubs, started, named, dispatched } = K;
  function ran() {
    const s = started(undefined, "tests/bin/a b.js");
    s.first = dispatched(call(s, "select", { input: { tests: [] } }));
    return s;
  }
  function failed() {
    const s = ran();
    call(s, "settle", { result: "fail" });
    return s;
  }
  function assertBaseline(s, c) {
    assert.deepStrictEqual([c.kind, c.tool], ["RUN", BASELINE]);
    const value = (f) => c.args[c.args.indexOf(f) + 1];
    assert.strictEqual(value("--session"), s.sid);
    assert.strictEqual(H.norm(value("--worktree")), H.norm(s.dir));
  }

  function settle() {
    test("only a pass completes the step", () => {
      const r = call(ran(), "settle", { result: "pass" });
      H.assertAction(r, "run");
      assertRuns(r, [advance("run_tests")]);
    });
    test("a failing run, and a background run without a usable outcome, stay pending and go to the baseline", () => {
      const s = ran();
      for (const result of ["fail", "timeout", "runner-error", "absent", "untrusted", "scan-failed"]) {
        const r = call(s, "settle", { result });
        H.assertAction(r, "run");
        notDone(r);
        assert.deepStrictEqual(r.cmds[0], { kind: "RUN", command: PENDING }, r.show);
        assert.strictEqual(r.runs.length, 2, r.show);
        assertBaseline(s, named(r)[1]);
      }
    });
    test("a run that could not happen, or skipped, only stays pending", () => {
      const s = ran();
      for (const result of ["unrunnable", "skip"]) {
        const r = call(s, "settle", { result });
        H.assertAction(r, "run");
        assertRuns(r, [PENDING]);
      }
    });
    test("a run without a dispatch cannot be settled", () => {
      const r = call(started(undefined, "tests/bin/a.js"), "settle", { result: "pass" });
      H.assertHalt(r, "blocked");
    });
  }

  function baseline() {
    test("baseline exit 0 reads the next step: the baseline completed this one", () => {
      const r = call(failed(), "baseline", { result: 0 });
      H.assertAction(r, "run");
      assertRuns(r, [nextStep("--next")]);
    });
    test("baseline exit 8 runs the same baseline again and nothing else", () => {
      const s = failed();
      const r = call(s, "baseline", { result: 8 });
      H.assertAction(r, "run");
      assert.strictEqual(r.runs.length, 1, r.show);
      assertBaseline(s, named(r)[0]);
    });
    test("every other baseline exit, known or not, stays pending with nothing to run", () => {
      const s = failed();
      for (const result of [1, 2, 3, 4, 5, 6, 7, 9, 10, 124, 255]) H.assertHalt(call(s, "baseline", { result }), "blocked");
    });
  }

  function dispatchAgain() {
    test("a second dispatch gets a payload of its own with the same tests", () => {
      const s = failed();
      const next = dispatched(call(s, "dispatch"));
      assert.notStrictEqual(H.norm(next.file), H.norm(s.first.file));
      assert.deepStrictEqual(next.payload, s.first.payload);
      assert.ok(fs.existsSync(s.first.file));
    });
    test("a dispatcher that cannot be found stops", () => {
      const s = ran();
      stubs.paths.set({ exit: 1, stderr: "fixture\n" });
      H.assertHalt(call(s, "dispatch"), "stop");
    });
  }

  function driverCommon() {
    test("argument errors exit 2", () => {
      H.assertUsage(K.run, ["--at", "start", "--session", "s"], [["--at", "start"], ["--at", "settle", "--session", "s"],
        ["--at", "settle", "--session", "s", "--result", "passed"], ["--at", "settle", "--session", "s", "--result", "PASS"],
        ["--at", "baseline", "--session", "s", "--result", "zero"], ["--at", "merge-base", "--session", "s", "--result", "x; y"]]);
    });
    test("a missing or broken state or input is blocked, a pass included", () => {
      H.assertHalt(K.at(W.session("run_tests"), "settle", { result: "pass" }), "blocked");
      const s = ran();
      H.assertHalt(call(s, "select"), "blocked");
      H.assertHalt(call(s, "select", { file: path.join(W.tmp, "absent.json") }), "blocked");
      H.assertHalt(call(s, "select", { input: "{\"broken\": " }), "blocked");
      W.breakControl(s.sid);
      H.assertHalt(call(s, "settle", { result: "pass" }), "blocked");
    });
    test("the driver settles nothing itself", () => {
      const s = ran();
      const before = W.workflowSteps(s.sid);
      call(s, "settle", { result: "pass" });
      assert.strictEqual(W.workflowSteps(s.sid), before);
    });
  }

  return { settle, baseline, dispatchAgain, driverCommon };
};
