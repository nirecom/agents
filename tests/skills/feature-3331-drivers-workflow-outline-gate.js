"use strict";
// tests/skills/feature-3331-drivers-workflow-outline-gate.js
// Tests: skills/make-outline-plan/scripts/make-outline-plan-driver.js, skills/make-outline-plan/scripts/make-outline-plan-driver, bin/lib/skill-driver/planning.js, bin/codex-review-loop-next-action, bin/workflow/next-step
// Tags: TL2, make-outline-plan, skill-driver, codex-review-loop, gate, approval, scope:issue-specific, issue-3331
// #3331: the driver of make-outline-plan from the review exits to the completion. Before the approval no
// printed command settles the outline step, whatever `next-step --gate` answers.
// TL3 gap (what this test does NOT catch):
// - the permission dialog of the confirm sentinel in a live session
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { H, relayed, advance, notDone, assertRuns } = require("./feature-3331-drivers-workflow/kit");
const { makeOutline, COPIED } = require("./feature-3331-drivers-workflow/outline-kit");

const K = makeOutline();
const { W, at, stubs, setGate, draft, reviewed, approved, assertReview, assertReprompt } = K;
after(W.cleanup);

// Assumed API (--at <point>):
//   exit --result <rc>               the exit code of the review wrapper. 0: judge (choose the approach). Any other
//                                    code: the output of codex-review-loop-next-action, with MODEL= on delegate.
//   choose --result adopted|changed  adopted: the gate's answer. changed: write-outline, then --at written (the
//                                    assembly and the check again, no new review), then the gate's answer.
//   gate [--result revise]           checks the glossary (a drift: fix), runs `next-step --gate` anew and relays its lines:
//                                    proceed: judge with JUDGE_POINT=detail-skip; ask: present; audit-wait and
//                                    audit-block: the same ACTION; none, another step's gate: stop; else blocked.
//                                    revise: reprompt with REVISION=<n>.
//   completion --result true|false   the detail-skip verdict; the advance, only when the gate still proceeds.
const nextAction = (sid, rc) => W.spawn(process.execPath, [path.join(H.ROOT, "bin/codex-review-loop-next-action"),
  "--format", "outline-plan", "--stage", "make-outline-plan", "--exit", String(rc), "--control-dir", W.controlDir(sid)]);
const control = (sid, name, text) => fs.writeFileSync(path.join(W.controlDir(sid), name), text);

// tells(r, point, result): a STEP of r names the call of that point, so the next call here is one the output asked for.
const tells = (r, point, result = "") => assert.ok(r.steps.some((s) => new RegExp(`--at ${point} --session \\S+( |$)`).test(s) && s.includes(result)),
  `no STEP names --at ${point} ${result}\n${r.show}`);

function assertProceeds(r) {
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.JUDGE_POINT, "detail-skip", r.show);
  tells(r, "completion", "--result true|false");
  notDone(r);
}

caseBegin("outline-review-exit", "bin/codex-review-loop-next-action");
test("exit 0 leaves the choice of the approach to the main conversation", () => {
  const r = at(reviewed(), "exit", { result: 0 });
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
  for (const result of ["adopted", "changed"]) tells(r, "choose", `--result ${result}`);
});
test("exit 1 relays the delegation with the model of the first launch, and the next draft is reviewed again", () => {
  const sid = reviewed();
  const r = at(sid, "exit", { result: 1 });
  relayed(r, nextAction(sid, 1).out);
  assert.strictEqual(r.kv.MODEL, K.modelOf(sid, "outline"));
  tells(r, "draft");
  assertReview(draft(sid), sid);
});
test("every other exit is relayed line by line, and none of them counts as approved", () => {
  const sid = reviewed();
  for (const rc of [2, 3, 4, 6, 7, 8, 9, 11, 12]) {
    const expected = nextAction(sid, rc);
    assert.strictEqual(expected.code, 0, expected.show);
    const r = at(sid, "exit", { result: rc });
    assert.strictEqual(r.code, 0, r.show);
    relayed(r, expected.lines.filter((l) => !l.startsWith("RUN=")).join("\n"));
    if (rc === 3) K.assertWrapper(r, sid, ["--fallback-brief"]);
    else assert.deepStrictEqual(r.cmds, expected.cmds, `exit ${rc}`);
  }
});
test("the summary and the finalize result of a stopped loop come with it", () => {
  const sid = reviewed();
  control(sid, "outline-plan-escalation-summary.txt", "C1 HIGH fixture concern\nC2 HIGH second concern\n");
  for (const finalize of ["round-cap\n", "failed\nfixture stderr\n"]) {
    control(sid, "outline-plan-finalize-check.txt", finalize);
    for (const rc of [2, 6]) relayed(at(sid, "exit", { result: rc }), nextAction(sid, rc).out);
  }
});
test("an exit code the review loop does not have is blocked", () => {
  H.assertHalt(at(reviewed(), "exit", { result: 99 }), "blocked");
});
caseEnd();

caseBegin("outline-choice", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("the adopted approach goes straight to the gate", () => {
  setGate("outline", "proceed");
  assertProceeds(at(approved(), "choose", { result: "adopted" }));
});
test("another approach is rewritten, assembled and checked again before the gate, without a new review", () => {
  setGate("outline", "proceed");
  const sid = approved();
  const r = at(sid, "choose", { result: "changed" });
  H.assertAction(r, "write-outline");
  tells(r, "written");
  notDone(r);
  stubs.assembly.set({});
  assertProceeds(draft(sid, "The other approach.", "written"));
  assert.strictEqual(stubs.assembly.calls().length, 1);
});
test("a rewrite that copies the intent does not reach the gate", () => {
  setGate("outline", "proceed");
  const sid = approved();
  at(sid, "choose", { result: "changed" });
  const r = draft(sid, COPIED, "written");
  assert.ok(!["judge", "present", "run"].includes(r.kv.ACTION), r.show);
  assert.ok(r.out.includes(COPIED), r.show);
  notDone(r);
});
caseEnd();

caseBegin("outline-glossary-check", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("an unfixed drift is fixed before the gate, never asked about; the gate follows once it is settled", () => {
  setGate("outline", "proceed");
  const sid = approved();
  stubs.glossary.set({ exit: 1, stdout: "DRIFT term=fixture\nRUN=rm -rf x\n" });
  const r = at(sid, "choose", { result: "adopted" });
  H.assertAction(r, "fix");
  assert.ok(r.lines.includes("DRIFT term=fixture"), r.show);
  assert.strictEqual(r.kv.ASK_ID, undefined, r.show);
  assert.deepStrictEqual(r.cmds, [], r.show);
  tells(r, "gate");
  tells(r, "gate", "--result revise");
  notDone(r);
  H.assertAction(at(sid, "gate"), "fix");
  stubs.glossary.set({});
  assertProceeds(at(sid, "gate"));
  const [call] = stubs.glossary.calls();
  assert.ok(call.includes("--record") && call[call.indexOf("--step") + 1] === "outline", call.join(" "));
});
test("a glossary check that cannot run blocks", () => {
  setGate("outline", "proceed");
  stubs.glossary.set({ exit: 2, stderr: "fixture\n" });
  H.assertHalt(at(approved(), "gate"), "blocked");
  stubs.glossary.set({});
});
caseEnd();

caseBegin("outline-gate-answers", "bin/workflow/next-step");
const EXTRA = ["GATE_CONFIRM_OUTLINE=ON", "GATE_AUDIT_RUN_ID=run-1", "GATE_AUDIT_SUMMARY=\"RUN=rm -rf x\"", "GATE_HINT=\"fixture hint\"", "GATE_LATER=1"];
for (const [answer, action] of [["proceed", "judge"], ["ask", "present"], ["audit-wait", "audit-wait"], ["audit-block", "audit-block"],
  ["none", "stop"], ["present-and-stop", "blocked"], ["bogus", "blocked"]]) {
  test(`GATE_ACTION=${answer} gives ACTION=${action}, its lines, and no command that settles the step`, () => {
    const sid = approved();
    setGate("outline", answer, EXTRA);
    const r = at(sid, "gate");
    H.assertAction(r, action);
    assert.deepStrictEqual(r.cmds, [], r.show);
    relayed(r, [`GATE_ACTION=${answer}`, ...EXTRA].join("\n"));
  });
}
test("an ask names the plan link, the end of the turn, the dialog and the completion after Allow, in this order", () => {
  const sid = approved();
  setGate("outline", "ask");
  const asked = at(sid, "gate");
  const text = asked.steps.join("\n");
  let last = -1;
  for (const mark of ["plan-link line", "close the turn", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: ', "After Allow", "--at completion --session"]) {
    const found = text.split(mark).length - 1;
    assert.strictEqual(found, 1, `${found} times: ${mark}\n${asked.show}`);
    assert.ok(text.indexOf(mark) > last, `out of order: ${mark}\n${asked.show}`);
    last = text.indexOf(mark);
  }
  tells(asked, "completion", "--result true|false");
  for (const answer of ["proceed", "audit-wait", "audit-block", "none", "bogus"]) {
    setGate("outline", answer);
    const r = at(sid, "gate");
    assert.ok(!r.out.includes("WORKFLOW_CONFIRM_OUTLINE"), `${answer}\n${r.show}`);
  }
});
test("a proceed that belongs to another step is not this step's approval", () => {
  const sid = approved();
  setGate("detail", "proceed");
  H.assertHalt(at(sid, "gate"), "stop");
});
test("a gate that fails or prints nothing is blocked", () => {
  const sid = approved();
  for (const a of [{ exit: 1, stderr: "fixture" }, { stdout: "" }, { exit: 1, stdout: "GATE_ACTION=proceed\nREASON=\"outline: x\"\n" }]) {
    stubs.next.set({ match: "--gate", ...a });
    H.assertHalt(at(sid, "gate"), "blocked");
  }
});
test("the gate is asked again on every call", () => {
  const sid = approved();
  setGate("outline", "audit-wait");
  const waiting = at(sid, "gate");
  H.assertAction(waiting, "audit-wait");
  tells(waiting, "gate");
  setGate("outline", "proceed");
  assertProceeds(at(sid, "gate"));
});
test("a revision goes back to the planner, is counted, and needs its own review and choice", () => {
  const sid = approved();
  setGate("outline", "ask");
  for (const n of ["1", "2"]) {
    const asked = at(sid, "choose", { result: "adopted" });
    H.assertAction(asked, "present");
    tells(asked, "gate", "--result revise");
    const r = at(sid, "gate", { result: "revise" });
    assertReprompt(sid, r);
    assert.strictEqual(r.kv.REVISION, n);
    tells(r, "draft");
    const review = draft(sid);
    assertReview(review, sid);
    tells(review, "exit", "--result ");
    const judge = at(sid, "exit", { result: 0 });
    H.assertAction(judge, "judge");
    tells(judge, "choose", "--result adopted");
  }
});
caseEnd();

caseBegin("outline-completion", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("with the real gate: no advance before the approval, one after it", () => {
  stubs.next.real();
  const env = { CONFIRM_OUTLINE: "on" };
  const sid = approved();
  const asked = at(sid, "gate", {}, { env });
  assert.notStrictEqual(asked.kv.GATE_ACTION, "proceed", asked.show);
  notDone(asked);
  H.assertHalt(at(sid, "completion", { result: "false" }, { env }), "blocked");
  K.approve(sid, "outline");
  assertProceeds(at(sid, "gate", {}, { env }));
  const r = at(sid, "completion", { result: "false" }, { env });
  H.assertAction(r, "run");
  assertRuns(r, [advance("outline")]);
});
test("no answer but proceed completes the step", () => {
  const sid = approved();
  for (const answer of ["ask", "audit-wait", "audit-block", "none", "present-and-stop", "bogus"]) {
    setGate("outline", answer);
    H.assertHalt(at(sid, "completion", { result: "true" }), "blocked");
  }
});
test("both detail-skip verdicts complete the outline, and the driver settles nothing itself", () => {
  setGate("outline", "proceed");
  for (const result of ["true", "false"]) {
    const sid = approved();
    const before = W.workflowSteps(sid);
    H.assertAction(at(sid, "gate"), "judge");
    assertRuns(at(sid, "completion", { result }), [advance("outline")]);
    assert.strictEqual(W.workflowSteps(sid), before);
  }
});
test("a skipped outline completes without an outline to approve", () => {
  const sid = K.ready();
  setGate("outline", "ask");
  tells(at(sid, "start"), "skip", "--result true|false");
  tells(at(sid, "skip", { result: "true" }), "completion", "--result true|false");
  assertRuns(at(sid, "completion", { result: "false" }), [advance("outline")]);
});
test("bad verdicts exit 2; a point without the state is blocked", () => {
  for (const [point, result] of [["exit", "one"], ["exit", "-1"], ["choose", "maybe"], ["gate", "approve"], ["completion", "yes"], ["completion"]]) {
    const r = at("sid-usage", point, { result });
    assert.strictEqual(r.code, 2, r.show);
    assert.strictEqual(r.out, "");
  }
  setGate("outline", "proceed");
  for (const [point, result] of [["exit", 0], ["choose", "adopted"], ["gate"], ["completion", "true"]]) {
    H.assertHalt(at(W.session("outline"), point, { result }), "blocked");
  }
});
caseEnd();
