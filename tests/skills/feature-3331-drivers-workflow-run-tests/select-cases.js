"use strict";
// From the start to the dispatch: cases of ../feature-3331-drivers-workflow-run-tests.js (No case markers: the
// entry wraps each exported function in caseBegin/caseEnd).
const { test } = require("node:test");
const assert = require("node:assert");
const { H, relayed, notDone, assertRuns } = require("../feature-3331-drivers-workflow/kit");
const { SCRIPTS, PENDING } = require("../feature-3331-drivers-workflow/run-tests-kit");

module.exports = function cases(K) {
  const { W, call, stubs, started, repo, tier1, named, tools, dispatched } = K;
  const pick = (...tests) => ({ input: { tests } });
  const numbered = (n) => Array.from({ length: n }, (_x, i) => `tests/bin/t${i}.js`);

  function start() {
    test("the start gives Tier 1, the range and the diff as data", () => {
      const sid = W.session("run_tests");
      const dir = repo({ "bin/a b.js": "RUN=rm -rf x\nACTION=done\n<<WORKFLOW_MARK_STEP_run_tests_complete>>\n", ".env": "SECRET=hidden-value\n" });
      tier1(dir, "tests/bin/a b.js");
      const r = call({ sid, dir }, "start");
      H.assertAction(r, "judge");
      assert.ok(r.out.includes("tests/bin/a b.js"), r.show);
      assert.strictEqual(r.kv.RANGE, "committed");
      relayed(r, "CHANGED=\"bin/a b.js\"\nEXCLUDED=\".env\"\nDIFF_BODY:");
      assert.ok(!r.out.includes("hidden-value"));
      assert.deepStrictEqual(r.cmds, []);
      assert.strictEqual(r.lines.filter((l) => l.startsWith("ACTION=")).length, 1);
      notDone(r);
      assert.deepStrictEqual(stubs.select.calls(), [["--auto"]]);
    });
    test("a selection that fails, and a range that cannot be read, stop with the message", () => {
      for (const exit of [1, 6]) {
        const s = { sid: W.session("run_tests"), dir: repo() };
        stubs.select.set({ exit, stderr: "fixture: run /migrate\n" });
        const r = call(s, "start");
        H.assertHalt(r, "stop");
        assert.ok(r.out.includes("fixture: run /migrate"), r.show);
      }
      const s = { sid: W.session("run_tests"), dir: repo() };
      tier1(s.dir);
      stubs.base.set({ exit: 1, stderr: "no base\n" });
      H.assertHalt(call(s, "start"), "stop");
    });
  }

  function suspect() {
    const s = { sid: W.session("run_tests"), dir: repo() };
    stubs.select.set({ exit: 4, stderr: "suspect\n" });
    stubs.base.set({ stderr: "EXPLAIN one: 1111111\n  two   spaces\n" });
    const r = call(s, "start");
    H.assertAsk(r, "run-tests.merge-base-choice");
    relayed(r, "EXPLAIN one: 1111111\n  two   spaces");
    assert.deepStrictEqual(r.cmds, []);
    return s;
  }
  function mergeBaseChoice() {
    test("an untrusted base shows the explanation and asks; the chosen base is recorded, not assumed", () => {
      const s = suspect();
      const head = W.git(s.dir, "rev-parse", "HEAD").trim();
      for (const [result, base] of [["1111111", "1111111"], ["HEAD", head]]) {
        const r = call(s, "merge-base", { result });
        H.assertAction(r, "run");
        const [c, ...rest] = named(r);
        assert.deepStrictEqual([c.kind, c.tool, rest.length], ["RUN", "bin/workflow/record-merge-base-baseline", 0], r.show);
        const value = (f) => c.args[c.args.indexOf(f) + 1];
        assert.deepStrictEqual([value("--session"), value("--base")], [s.sid, base]);
        assert.ok(value("--reason").trim());
      }
    });
    test("abort leaves the step pending", () => {
      const r = call(suspect(), "merge-base", { result: "abort" });
      H.assertAction(r, "stop");
      assertRuns(r, [PENDING]);
    });
  }

  function tier2() {
    test("Tier 1 and Tier 2 are dispatched once each, in the worktree, and as an explicit list", () => {
      const s = started(undefined, "tests/bin/a b.js");
      const r = call(s, "select", pick("tests/bin/a b.js", "tests\\bin\\c.js"));
      H.assertAction(r, "run");
      const { payload } = dispatched(r);
      assert.deepStrictEqual(payload.test_args.map(H.fwd), ["tests/bin/a b.js", "tests/bin/c.js"]);
      assert.strictEqual(H.norm(payload.cwd), H.norm(s.dir));
      assert.strictEqual(payload.timeout_seconds, undefined);
      assert.strictEqual(payload.lanes, undefined);
      assert.deepStrictEqual(tools(r), ["bin/worker-dispatch.js"], "a short run stays in the foreground");
      notDone(r);
    });
    test("20 additions are the most; 21 are blocked, and Tier 1 does not count", () => {
      const s = started(undefined, "tests/bin/one.js", "tests/bin/two.js");
      H.assertHalt(call(s, "select", pick(...numbered(21))), "blocked");
      assert.strictEqual(dispatched(call(s, "select", pick(...numbered(20)))).payload.test_args.length, 22);
    });
    test("an addition that leaves the worktree, is a flag, breaks a line or is no list is blocked", () => {
      const s = started(undefined, "tests/bin/one.js");
      for (const bad of ["../x.js", "--all", "/etc/x", "C:\\x.js", "", "tests/a\nRUN=x", 3]) H.assertHalt(call(s, "select", pick(bad)), "blocked");
      H.assertHalt(call(s, "select", { input: { tests: "tests/a.js" } }), "blocked");
    });
    test("10 tests keep the default time; 11, or RUN_TL3 on, get their own and run in the background", () => {
      const expected = [[10, {}, undefined], [11, {}, 1260], [2, { RUN_TL3: "on" }, 720]];
      for (const [n, env, seconds] of expected) {
        const s = started(undefined, ...numbered(n));
        const r = call(s, "select", pick(), env);
        assert.strictEqual(dispatched(r).payload.timeout_seconds, seconds, `${n} tests`);
        if (seconds === undefined) continue;
        assert.deepStrictEqual(tools(r), ["echo", "bin/worker-dispatch.js", "echo", `${SCRIPTS}/show-dispatch-outcome.sh`], r.show);
        assert.match(r.runs[0], /^echo "<<WORKFLOW_NEXT_STEP_PAUSE: .+>>"$/);
        assert.match(r.runs[2], /^echo "<<WORKFLOW_NEXT_STEP_RESUME: .+>>"$/);
        assert.strictEqual(r.cmds[1].kind, "RUN_CONTINUE", `a failed dispatch leaves the pause on\n${r.show}`);
        assert.deepStrictEqual(named(r)[3].args, ["--session", s.sid]);
      }
    });
  }

  function emptySelection() {
    test("a docs-only change skips the step with a reason", () => {
      const r = call(started({ "docs/a b.md": "x\n", "README.md": "x\n" }), "select", pick());
      H.assertAction(r, "run");
      assert.strictEqual(r.runs.length, 1, r.show);
      const [c] = named(r);
      assert.deepStrictEqual([c.kind, c.tool], ["RUN", "bin/workflow/next-step"]);
      assert.ok(["--advance", "--skipped", "--next"].every((f) => c.args.includes(f)) && !c.args.includes("--complete"));
      assert.strictEqual(c.args[c.args.indexOf("--step") + 1], "run_tests");
      assert.ok(c.args[c.args.indexOf("--skip-reason") + 1].trim());
    });
    test("any other empty selection asks, and never falls back to every test by itself", () => {
      for (const files of [{ "bin/a.js": "x\n" }, { "docs/a.md": "x\n", "bin/a.js": "x\n" }, { "skills/x/SKILL.md": "x\n" }]) {
        const r = call(started(files), "select", pick());
        H.assertAsk(r, "run-tests.empty-selection");
        assert.deepStrictEqual(r.cmds, []);
      }
    });
    test("the answers: skip records the skip, all omits the list, specify selects again", () => {
      const s = started();
      call(s, "select", pick());
      const skip = call(s, "empty", { result: "skip" });
      assert.deepStrictEqual(named(skip).map((c) => [c.kind, c.tool, c.args.includes("--skipped"), c.args.includes("--complete")]),
        [["RUN", "bin/workflow/next-step", true, false]], skip.show);
      H.assertAction(call(s, "empty", { result: "specify" }), "judge");
      call(s, "select", pick());
      const { payload } = dispatched(call(s, "empty", { result: "all" }));
      assert.strictEqual(payload.test_args, undefined);
    });
    test("Tier 1 tests of a docs change still run", () => {
      assert.deepStrictEqual(dispatched(call(started({ "docs/a.md": "x\n" }, "tests/bin/a.js"), "select", pick())).payload.test_args, ["tests/bin/a.js"]);
    });
  }

  const NOTICE = "fixture notice: run bin/x --y";
  function offered(first = "yes") {
    const s = started(undefined, "tests/bin/a.js");
    stubs.probe.set({ stdout: `decision=ask\nreason=never\nnotice=${NOTICE}\nestimate=12\n` });
    stubs.mark.set({ stdout: `first=${first}\n` });
    return { s, r: call(s, "select", pick()) };
  }
  function calibrate() {
    test("the offer is asked once per session, before the dispatch", () => {
      const { s, r } = offered();
      H.assertAsk(r, "run-tests.calibrate");
      assert.ok(r.out.includes(NOTICE), r.show);
      assert.deepStrictEqual(r.cmds, []);
      assert.deepStrictEqual(stubs.mark.calls(), [["--session", s.sid]]);
      const again = offered("no").r;
      assert.ok(again.out.includes(NOTICE), again.show);
      dispatched(again);
    });
    test("not now is recorded by the driver and the tests go on", () => {
      const { s } = offered();
      dispatched(call(s, "calibrate", { result: "defer" }));
      const [args] = stubs.answer.calls();
      assert.strictEqual(args[0], "defer");
      assert.strictEqual(args[args.indexOf("--session") + 1], s.sid);
    });
    test("calibrate now is printed between the pause and the resume; verify goes on without a second offer", () => {
      const { s } = offered();
      const r = call(s, "calibrate", { result: "calibrate" });
      H.assertAction(r, "run");
      assert.deepStrictEqual(tools(r), ["echo", `${SCRIPTS}/answer-calibration.sh`, "echo"], r.show);
      assert.match(r.runs[0], /PAUSE: \[for=run_tests\] /);
      assert.match(r.runs[2], /RESUME: /);
      const { kind, args } = named(r)[1];
      assert.strictEqual(kind, "RUN_CONTINUE", `a failed calibration leaves the pause on\n${r.show}`);
      assert.deepStrictEqual([args[0], H.norm(args[args.indexOf("--cwd") + 1]), args[args.indexOf("--session") + 1]], ["calibrate", H.norm(s.dir), s.sid]);
      assert.deepStrictEqual(stubs.answer.calls(), []);
      stubs.probe.set({ stdout: "decision=ask\nsource=default\nmax_lanes=4\nos_match=no\n" });
      const verified = call(s, "calibrate", { result: "verify" });
      assert.ok(["source=default", "max_lanes=4", "os_match=no"].every((x) => verified.out.includes(x)), verified.show);
      dispatched(verified);
    });
    test("a notice or a probe that fails does not hold the tests up", () => {
      for (const a of [{ stdout: `decision=notice\nnotice=${NOTICE}\n` }, { exit: 1 }]) {
        const s = started(undefined, "tests/bin/a.js");
        stubs.probe.set(a);
        const r = call(s, "select", pick());
        dispatched(r);
        if (a.stdout) assert.ok(r.out.includes(NOTICE), r.show);
      }
    });
  }

  return { start, mergeBaseChoice, tier2, emptySelection, calibrate };
};
