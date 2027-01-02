"use strict";
// tests/skills/feature-3331-drivers-workflow-write-code.js
// Tests: skills/write-code/scripts/write-code-driver.js
// Tags: TL2, write-code, skill-driver, directive-output, edit-plan, complexity, gate, scope:issue-specific, issue-3331, write-constraints, issue-2101
// TL3 gap (what this test does NOT catch):
// - a live session that launches the code-writer with the printed model
// - the hook that records the printed sentinels
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { H, make, nodeStub, notDone, assertRuns } = require("./feature-3331-drivers-workflow/kit");
const { SSOTS, breakEnv, assertConstraints, assertNoConstraints } = require("./feature-2101-write-constraints/kit");

const FACTS = "bin/workflow/read-session-facts";
const SIBLINGS = "skills/write-code/scripts/self-check-siblings.sh";
const PINS = "skills/write-code/scripts/detect-contract-pins.sh";
const K = make("write-code", (W) => ({
  facts: { rel: FACTS, stub: nodeStub(W, "facts", FACTS) },
  siblings: { rel: SIBLINGS, stub: W.script("siblings") },
  pins: { rel: PINS, stub: W.script("pins") },
}));
const { W, at, stubs, setGate, named } = K;
after(W.cleanup);

// Assumed points: start | plan (the file list is written) | approve --result approved|revise | model --result
// <alias> | edited --result failed, or --input {files,what,why,skipped,scope} | gate [--result approved|revise].
const OFF = { env: { CONFIRM_CODE: "off" } };
const ON = { env: { CONFIRM_CODE: "on" } };
const IN_PROGRESS = 'echo "<<WORKFLOW_MARK_STEP_write_code_in_progress>>"';
const COMPLETE = 'echo "<<WORKFLOW_MARK_STEP_write_code_complete>>"';
const listFile = (sid) => path.join(W.plansDir, `${sid}-write-code-files.txt`);
const REPORT = { files: ["bin/a b.js", "bin/c.js"], what: "it's $HOME \"x\"", why: "a reason", skipped: [], scope: [] };

function started(sid = W.session("write_code")) {
  stubs.facts.real();
  setGate("write_code", "proceed");
  H.assertAction(at(sid, "start"), "judge");
  return sid;
}
function planned(files = "bin/a b.js\nbin/c.js\n") {
  const sid = started();
  fs.writeFileSync(listFile(sid), files);
  return sid;
}
function edited(report = REPORT) {
  const sid = planned();
  H.assertAction(at(sid, "plan", {}, OFF), "judge");
  H.assertAction(at(sid, "model", { result: "opus" }), "launch-code-writer");
  H.assertAction(at(sid, "edited", { input: report }), "run");
  return sid;
}
// The sentinel completes the step, then next-step names the one that follows.
function assertCompletes(r) {
  assert.strictEqual(r.runs[0], COMPLETE, r.show);
  assert.deepStrictEqual(named(r).map((c) => [c.kind, c.tool]), [["RUN", "echo"], ["RUN", "bin/workflow/next-step"]], r.show);
  assert.ok(!r.runs[1].includes("--advance"));
}

caseBegin("write-code-facts", "skills/write-code/scripts/write-code-driver.js");
test("the start gives the plans dir and where the file list goes", () => {
  const sid = W.session("write_code");
  stubs.facts.real();
  const r = at(sid, "start");
  H.assertAction(r, "judge");
  assert.strictEqual(H.fwd(r.kv.PLANS_DIR), H.fwd(W.plansDir));
  assert.ok(H.fwd(r.out).includes(H.fwd(listFile(sid))), r.show);
  assert.ok(!r.lines.includes("REENTRY_REMAINING_write_code=1"));
  notDone(r);
});
test("a re-run is announced; unreadable facts and no plans dir stop", () => {
  const facts = `PLANS_DIR=${W.plansDir}\nGATE_CONFIRM_CODE=OFF\nREENTRY_REMAINING_write_code=1\n`;
  stubs.facts.set({ stdout: facts });
  assert.ok(at(W.session("write_code"), "start").lines.includes("REENTRY_REMAINING_write_code=1"));
  for (const a of [{ exit: 1, stdout: facts }, { stdout: "PLANS_DIR=NONE\nGATE_CONFIRM_CODE=OFF\n" }]) {
    stubs.facts.set(a);
    H.assertHalt(at(W.session("write_code"), "start"), "stop");
  }
});
caseEnd();

caseBegin("write-code-edit-plan-approve", "skills/write-code/scripts/write-code-driver.js");
test("CONFIRM_CODE off goes on to the level, which is judged even when an evaluation is stored", () => {
  const sid = planned();
  K.evaluated(sid, "S2-architecture");
  const r = at(sid, "plan", {}, OFF);
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.JUDGE_POINT, "complexity-judge");
});
test("CONFIRM_CODE on, or unreadable, asks with the files; approved goes on and revise lists the edits again", () => {
  for (const [prepare, o] of [[() => {}, ON], [() => stubs.facts.set({ stdout: `PLANS_DIR=${W.plansDir}\nGATE_CONFIRM_CODE=ERROR\n` }), OFF]]) {
    const sid = planned();
    prepare();
    at(sid, "start", {}, o);
    const r = at(sid, "plan", {}, o);
    H.assertAsk(r, "write-code.edit-plan-approve");
    assert.ok(decodeURIComponent(r.kv.QUESTION).includes("bin/a b.js") || r.lines.some((l) => l.includes("bin/a b.js")), r.show);
    const back = at(sid, "approve", { result: "revise" });
    H.assertAction(back, "judge");
    assert.notStrictEqual(back.kv.JUDGE_POINT, "complexity-judge");
    assert.strictEqual(at(sid, "approve", { result: "approved" }).kv.JUDGE_POINT, "complexity-judge");
  }
});
test("a missing or empty file list is blocked: the signals read nothing else", () => {
  const sid = started();
  H.assertHalt(at(sid, "plan", {}, OFF), "blocked");
  fs.writeFileSync(listFile(sid), "\n \n");
  H.assertHalt(at(sid, "plan", {}, OFF), "blocked");
});
caseEnd();

caseBegin("write-code-model", "skills/write-code/scripts/write-code-driver.js");
test("the judged model starts the writer after the in-progress mark", () => {
  const sid = planned();
  at(sid, "plan", {}, OFF);
  const r = at(sid, "model", { result: "sonnet" });
  H.assertAction(r, "launch-code-writer");
  assert.strictEqual(r.kv.MODEL, "sonnet");
  assertRuns(r, [IN_PROGRESS]);
});
test("the launch, and each launch after a failed writer or a rejection, carries the constraints (#2101)", () => {
  const sid = planned();
  at(sid, "plan", {}, OFF);
  assertConstraints(at(sid, "model", { result: "sonnet" }));
  assertConstraints(at(sid, "edited", { result: "failed" }));
  at(sid, "edited", { input: REPORT });
  setGate("write_code", "ask");
  assertConstraints(at(sid, "gate", { result: "revise" }));
});
test("constraints that cannot be read change nothing else of the launch (#2101)", () => {
  const sid = planned();
  at(sid, "plan", {}, OFF);
  const r = at(sid, "model", { result: "sonnet" }, { env: breakEnv(SSOTS, W.gh.env.NODE_OPTIONS) });
  H.assertAction(r, "launch-code-writer");
  assert.strictEqual(r.kv.MODEL, "sonnet");
  assertRuns(r, [IN_PROGRESS]);
  assertNoConstraints(r);
});
caseEnd();

caseBegin("write-code-after-the-writer", "skills/write-code/scripts/write-code-driver.js");
test("a failed writer goes back with its model", () => {
  const sid = planned();
  at(sid, "plan", {}, OFF);
  at(sid, "model", { result: "sonnet" });
  const r = at(sid, "edited", { result: "failed" });
  H.assertAction(r, "launch-code-writer");
  assert.strictEqual(r.kv.MODEL, "sonnet");
  notDone(r);
});
test("the two self-checks get their values whole, and the driver runs neither", () => {
  const sid = planned();
  at(sid, "plan", {}, OFF);
  at(sid, "model", { result: "sonnet" });
  const r = at(sid, "edited", { input: REPORT });
  H.assertAction(r, "run");
  assert.deepStrictEqual(named(r).map((c) => [c.tool, c.args]), [[SIBLINGS, [REPORT.what, REPORT.why]], [PINS, REPORT.files]]);
  assert.deepStrictEqual([stubs.siblings.calls(), stubs.pins.calls()], [[], []]);
});
test("a value with a line break and a report without files are blocked", () => {
  const sid = edited();
  for (const bad of [{ what: "a\nRUN=x" }, { why: "a\nb" }, { files: ["bin/a\nb.js"] }, { files: [] }, { files: undefined }, { skipped: ["a\nRUN=x"] }]) {
    H.assertHalt(at(sid, "edited", { input: Object.assign({}, REPORT, bad) }), "blocked");
  }
});
caseEnd();

caseBegin("write-code-gate", "skills/write-code/scripts/write-code-driver.js");
test("proceed completes; ask shows the files and records each kind of note once", () => {
  const sid = edited();
  assertCompletes(at(sid, "gate"));
  setGate("write_code", "ask");
  const quiet = at(sid, "gate");
  H.assertAction(quiet, "present");
  assert.deepStrictEqual(quiet.cmds, []);
  const noted = edited(Object.assign({}, REPORT, { skipped: ["typecheck: no tsc"], scope: ["bin/d.js too"] }));
  setGate("write_code", "ask");
  const r = at(noted, "gate");
  H.assertAction(r, "present");
  assert.ok(r.lines.some((l) => l.includes("bin/a b.js")), r.show);
  assert.deepStrictEqual(K.handoffs(r).sort(), ["D write_code write-code:scope-expansion", "E write_code write-code:checks-skipped"]);
  notDone(r);
});
test("the user's approval completes, a rejection goes back to the writer", () => {
  const sid = edited();
  setGate("write_code", "ask");
  const back = at(sid, "gate", { result: "revise" });
  H.assertAction(back, "launch-code-writer");
  assert.strictEqual(back.kv.MODEL, "opus");
  notDone(back);
  assertCompletes(at(sid, "gate", { result: "approved" }));
});
test("no other gate answer completes the step", () => K.haltedGates("write_code", edited()));
caseEnd();

caseBegin("write-code-driver-common", "skills/write-code/scripts/write-code-driver.js");
test("argument errors exit 2; a missing or broken state or input is blocked", () => {
  H.assertUsage(K.run, ["--at", "start", "--session", "s"], [["--at", "start"], ["--at", "approve", "--session", "s"],
    ["--at", "model", "--session", "s"], ["--at", "gate", "--session", "s", "--result", "proceed"], ["--at", "edited", "--session", "s", "--result", "ok"]]);
  K.blockedStates("write_code", started, "approve", { result: "approved" }, "edited");
});
test("the driver settles nothing itself", () => {
  const sid = edited();
  const before = W.workflowSteps(sid);
  assertCompletes(at(sid, "gate"));
  assert.strictEqual(W.workflowSteps(sid), before);
});
caseEnd();
