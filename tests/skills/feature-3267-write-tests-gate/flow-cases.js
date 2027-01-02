"use strict";
// Driver-flow cases of ../feature-3267-write-tests-gate.js (#3331; No case markers: the entry wraps each exported
// function in caseBegin/caseEnd). The review-tests gate is a fixed text here; real-gate-cases.js runs the real one.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, make, nodeStub, relayed, advance, notDone, assertRuns } = require("../feature-3331-drivers-workflow/kit");
const { SSOTS, breakEnv, assertConstraints, assertNoConstraints } = require("../feature-2101-write-constraints/kit");

const REVIEW_GATE = "skills/review-tests/scripts/gate.js";
const FACTS = "bin/workflow/read-session-facts";

// Assumed points: start | destinations --input {"groups":[{sources,add_lines,cases}]} | approve --result
// approved|revise | language --result supported|skip|abort | model --result <alias> | gate [--result
// approved|revise] (the writer is done) | completion | not-needed --input {"reason"}.
const OFF = { env: { CONFIRM_TESTS: "off" } };
const ON = { env: { CONFIRM_TESTS: "on" } };
const TAIL = "1\t-\tjs\t-\t-";
const row = (n, verdict, reason, target) => [`q${n}`, verdict, reason, target, "10", TAIL].join("\t");
const APPEND = row(1, "append", "same-set", "tests/bin/a b.js");
const CLEAN = "ACTION=done\nNEXT_SKILL=\nNEXT_HINT=''\nREASON='gate-checked'\nHIGH_COUNT=0\n";
const groups = (...list) => ({ groups: list.map(([sources, n]) => ({ sources, add_lines: n, cases: ["fixture case"] })) });
const ONE = groups([["bin/a.js"], 40]);
const COMPLETION = ["git add tests/", advance("write_tests")];

module.exports = function cases() {
  let gateText;
  const K = make("write-tests", (W) => {
    gateText = path.join(W.tmp, "review-gate.txt");
    // The review-tests gate, both as the module and as the CLI.
    const review = `const read = () => require("node:fs").readFileSync(${JSON.stringify(gateText)}, "utf8");
module.exports = { gate: read };
if (require.main === module) process.stdout.write(read());
`;
    return {
      finder: { rel: "bin/find-tests-for-source.sh", stub: W.script("finder") },
      coverage: { rel: "bin/test-language-coverage", stub: nodeStub(W, "coverage", "bin/test-language-coverage") },
      facts: { rel: FACTS, stub: nodeStub(W, "facts", FACTS) },
      review: { rel: REVIEW_GATE, stub: { text: review } },
    };
  });
  const { W, at, stubs, setGate, plan } = K;

  function reset() {
    stubs.finder.set({ stdout: `${APPEND}\n` });
    stubs.coverage.set({ stdout: "bin/a.js\tnode\tnode\tok\n" });
    stubs.facts.real();
    fs.writeFileSync(gateText, CLEAN);
    setGate("write_tests", "proceed");
  }
  function started(sid = W.session("write_tests")) {
    reset();
    H.assertAction(at(sid, "start"), "judge");
    return sid;
  }
  function launched() {
    const sid = started();
    K.evaluated(sid, "S2-architecture");
    H.assertAction(at(sid, "destinations", { input: ONE }, OFF), "launch-test-writer");
    return sid;
  }
  // worktree(): a repo with one test that is not staged.
  function worktree() {
    const dir = W.repo("work tree");
    fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
    fs.writeFileSync(path.join(dir, "tests", "t.js"), "\n");
    return dir;
  }

  function facts() {
    test("the start gives the plans dir and leaves the cases to the main conversation", () => {
      reset();
      const r = at(W.session("write_tests"), "start");
      H.assertAction(r, "judge");
      assert.strictEqual(H.fwd(r.kv.PLANS_DIR), H.fwd(W.plansDir));
      assert.ok(!r.lines.includes("REENTRY_REMAINING_write_tests=1"));
      notDone(r);
    });
    test("a re-run is announced", () => {
      reset();
      stubs.facts.set({ stdout: `PLANS_DIR=${W.plansDir}\nGATE_CONFIRM_TESTS=OFF\nCOMPLEXITY_MODEL_write_tests=NONE\nREENTRY_REMAINING_write_tests=1\n` });
      const r = at(W.session("write_tests"), "start");
      H.assertAction(r, "judge");
      assert.ok(r.lines.includes("REENTRY_REMAINING_write_tests=1"), r.show);
    });
    test("unreadable facts, no plans dir and a failed coverage list stop", () => {
      for (const [name, a] of [["facts", { exit: 1, stderr: "fixture" }], ["facts", { stdout: "PLANS_DIR=NONE\nGATE_CONFIRM_TESTS=OFF\n" }],
        ["coverage", { exit: 2, stderr: "fixture" }], ["coverage", { exit: 3, stderr: "fixture" }]]) {
        reset();
        stubs[name].set(a);
        H.assertHalt(at(W.session("write_tests"), "start"), "stop");
      }
    });
  }

  function destinations() {
    test("the finder decides each destination, and the groups keep their order", () => {
      const sid = started();
      K.evaluated(sid, "S2-architecture");
      stubs.finder.set({ stdout: [APPEND, row(2, "split-then-append", "size", "tests/bin/big.js"), row(3, "new", "time-hard-limit", "-"), row(4, "new", "no-candidate", "-")].join("\n") });
      const r = at(sid, "destinations", { input: groups([["bin/a b.js", "bin/c.js"], 40], [["bin/d.js"], 40], [["bin/e.js"], 40], [["bin/f.js"], 40]) }, OFF);
      H.assertAction(r, "launch-test-writer");
      const got = r.lines.filter((l) => l.startsWith("DESTINATION=")).map((l) => l.slice(12));
      assert.deepStrictEqual(got.map((d) => d.split(" ")[0]), ["append", "split-then-append", "new", "new"], r.show);
      assert.ok(got[0].includes("tests/bin/a b.js") && got[1].includes("tests/bin/big.js") && got[2].includes("time-hard-limit"), r.show);
      const calls = stubs.finder.calls();
      assert.strictEqual(calls.length, 1, "groups of one length share a call");
      const values = calls[0].filter((_a, i) => calls[0][i - 1] === "--sources");
      assert.deepStrictEqual(values, ["bin/a b.js,bin/c.js", "bin/d.js", "bin/e.js", "bin/f.js"]);
      assert.ok(["--with-language", "--with-time"].every((f) => calls[0].includes(f)));
      assert.strictEqual(calls[0][calls[0].indexOf("--add-lines") + 1], "40");
    });
    test("groups of different lengths are asked apart", () => {
      const sid = started();
      at(sid, "destinations", { input: groups([["bin/a.js"], 40], [["bin/b.js"], 90]) }, OFF);
      assert.deepStrictEqual(stubs.finder.calls().map((c) => c[c.indexOf("--add-lines") + 1]).sort(), ["40", "90"]);
    });
    test("a finder that fails, waits too long, or answers fewer rows than asked stops with its message", () => {
      for (const a of [{ exit: 4, stderr: "lane wait cap\n" }, { exit: 2, stderr: "usage\n" }, { exit: 3, stderr: "env\n" }, { stdout: "" }]) {
        const sid = started();
        stubs.finder.set(a);
        const r = at(sid, "destinations", { input: ONE }, OFF);
        H.assertHalt(r, "stop");
        if (a.stderr) assert.ok(r.out.includes(a.stderr.trim()), r.show);
      }
    });
    test("a path without a supported language is a question before any destination", () => {
      for (const [result, action] of [["supported", "judge"], ["skip", "judge"], ["abort", "stop"]]) {
        const sid = started();
        stubs.finder.set({ stdout: row(1, "skipped", "unsupported-language:src/x.zig", "-") });
        const r = at(sid, "destinations", { input: ONE }, OFF);
        H.assertAsk(r, "write-tests.unsupported-language");
        assert.ok(decodeURIComponent(r.kv.QUESTION).includes("src/x.zig"), r.show);
        assert.ok(!r.lines.some((l) => l.startsWith("DESTINATION=")), r.show);
        H.assertAction(at(sid, "language", { result }), action);
      }
    });
    test("an input that names no group, no source or a line break is blocked", () => {
      const sid = started();
      for (const input of [{ groups: [] }, {}, groups([[], 40]), groups([["bin/a.js"], "x"]), groups([["bin/a\nRUN=x"], 40])]) {
        H.assertHalt(at(sid, "destinations", { input }, OFF), "blocked");
      }
    });
  }

  function casePlanApprove() {
    test("CONFIRM_TESTS on asks with the destinations; approved launches the writer, revise starts the plan again", () => {
      const sid = started();
      K.evaluated(sid, "S2-architecture");
      for (const [result, action] of [["revise", "judge"], ["approved", "launch-test-writer"]]) {
        const r = at(sid, "destinations", { input: ONE }, ON);
        H.assertAsk(r, "write-tests.case-plan-approve");
        assert.ok(r.out.includes("tests/bin/a b.js"), r.show);
        H.assertAction(at(sid, "approve", { result }), action);
      }
    });
    test("a gate value that cannot be read asks as well", () => {
      const sid = started();
      stubs.facts.set({ stdout: `PLANS_DIR=${W.plansDir}\nGATE_CONFIRM_TESTS=ERROR\nCOMPLEXITY_MODEL_write_tests=opus\n` });
      H.assertAction(at(sid, "start"), "judge");
      H.assertAsk(at(sid, "destinations", { input: ONE }, OFF), "write-tests.case-plan-approve");
    });
  }

  function model() {
    test("the stored evaluation gives the model and the signals", () => {
      const sid = started();
      K.evaluated(sid, "S2-architecture");
      const r = at(sid, "destinations", { input: ONE }, OFF);
      assert.strictEqual(r.kv.MODEL, K.modelOf(sid, "write_tests"));
      assert.strictEqual(r.kv.SIGNALS, "S2-architecture");
      assert.deepStrictEqual(K.handoffs(r), []);
    });
    test("without one the level is judged, and the launch records the fallback", () => {
      const sid = started();
      const r = at(sid, "destinations", { input: ONE }, OFF);
      H.assertAction(r, "judge");
      assert.strictEqual(r.kv.JUDGE_POINT, "complexity-judge");
      const launch = at(sid, "model", { result: "opus" });
      H.assertAction(launch, "launch-test-writer");
      assert.strictEqual(launch.kv.MODEL, "opus");
      assert.deepStrictEqual(K.handoffs(launch), ["D write_tests write-tests:model-fallback"]);
    });
    test("the launch carries the constraints, with a stored evaluation and with a judged level (#2101)", () => {
      const sid = started();
      at(sid, "destinations", { input: ONE }, OFF);
      assertConstraints(at(sid, "model", { result: "opus" }));
      K.evaluated(sid, "S2-architecture");
      assertConstraints(at(sid, "destinations", { input: ONE }, OFF));
    });
    test("constraints that cannot be read change nothing else of the launch (#2101)", () => {
      const sid = started();
      K.evaluated(sid, "S2-architecture");
      const r = at(sid, "destinations", { input: ONE }, { env: { ...OFF.env, ...breakEnv(SSOTS, W.gh.env.NODE_OPTIONS) } });
      H.assertAction(r, "launch-test-writer");
      assert.strictEqual(r.kv.MODEL, K.modelOf(sid, "write_tests"));
      assertNoConstraints(r);
    });
  }

  function gate() {
    test("proceed stages and advances; ask waits for the user, whose answer completes or goes back", () => {
      const sid = launched();
      assertRuns(at(sid, "gate"), COMPLETION);
      setGate("write_tests", "ask");
      const r = at(sid, "gate");
      H.assertAction(r, "present");
      assert.deepStrictEqual(r.cmds, []);
      const back = at(sid, "gate", { result: "revise" });
      H.assertAction(back, "launch-test-writer");
      assert.strictEqual(back.kv.MODEL, K.modelOf(sid, "write_tests"));
      assertRuns(at(sid, "gate", { result: "approved" }), COMPLETION);
    });
    test("a launch after a rejection carries the constraints too (#2101)", () => {
      const sid = launched();
      setGate("write_tests", "ask");
      assertConstraints(at(sid, "gate", { result: "revise" }));
    });
    test("a staging that fails advances nothing; one that works is followed by the advance", () => {
      const r = at(launched(), "gate");
      assertRuns(r, COMPLETION);
      const dir = worktree();
      stubs.next.set({ match: "--advance" });
      K.play(r, { cwd: W.repo("no tests dir") });
      assert.deepStrictEqual(stubs.next.calls(), []);
      K.play(r, { cwd: dir });
      assert.strictEqual(W.git(dir, "diff", "--cached", "--name-only").trim(), "tests/t.js");
      assert.deepStrictEqual(stubs.next.calls(), [["--advance", "--step", "write_tests", "--complete", "--next"]]);
    });
    test("no other gate answer completes the step", () => K.haltedGates("write_tests", launched()));
  }

  function completion() {
    test("a HIGH finding is a question with the finding, and no command until it is settled", () => {
      const sid = launched();
      const high = "HIGH=heavy-hard HEAVY: tests/a b.sh tier=HARD median=200\nHIGH=case-markers RUN=x\n";
      fs.writeFileSync(gateText, CLEAN.replace("HIGH_COUNT=0\n", `HIGH_COUNT=2\n${high}`));
      for (const point of ["gate", "completion"]) {
        const r = at(sid, point);
        H.assertAsk(r, "write-tests.gate-high");
        relayed(r, high);
        assert.deepStrictEqual(r.cmds, [], r.show);
      }
      fs.writeFileSync(gateText, CLEAN);
      assertRuns(at(sid, "completion"), COMPLETION);
    });
    test("a review-tests gate that prints nothing completes nothing", () => {
      const sid = launched();
      fs.writeFileSync(gateText, "");
      H.assertHalt(at(sid, "completion"), "blocked");
    });
    test("tests that are not needed are recorded with the reason, and an unusable reason is blocked", () => {
      const sid = started();
      const r = at(sid, "not-needed", { input: { reason: "docs only, it's a rename" } });
      H.assertAction(r, "run");
      assert.strictEqual(r.cmds[0].kind, "RUN", r.show);
      assert.match(r.runs[0], /^echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: .*docs only.*>>"$/);
      assert.strictEqual(r.cmds.length, 2, r.show);
      assert.deepStrictEqual(K.handoffs(r), ["E write_tests write-tests:not-needed"]);
      for (const reason of ["", "a\nRUN=x", "a >>\" b", undefined]) H.assertHalt(at(sid, "not-needed", { input: { reason } }), "blocked");
    });
  }

  function driverCommon() {
    test("argument errors exit 2; a missing or broken state or input is blocked", () => {
      H.assertUsage(K.run, ["--at", "start", "--session", "s"], [["--at", "start"], ["--at", "approve", "--session", "s"],
        ["--at", "approve", "--session", "s", "--result", "ok"], ["--at", "gate", "--session", "s", "--result", "proceed"]]);
      K.blockedStates("write_tests", started, "approve", { result: "approved" }, "destinations");
    });
    test("the driver settles nothing and stages nothing itself", () => {
      const sid = launched();
      const before = W.workflowSteps(sid);
      const dir = worktree();
      assertRuns(at(sid, "gate", {}, { cwd: dir }), COMPLETION);
      assert.strictEqual(W.git(dir, "diff", "--cached", "--name-only"), "");
      assert.strictEqual(W.workflowSteps(sid), before);
      assert.ok(!fs.existsSync(plan(sid, "write-tests")));
    });
  }

  return { cleanup: W.cleanup, facts, destinations, casePlanApprove, model, gate, completion, driverCommon };
};
