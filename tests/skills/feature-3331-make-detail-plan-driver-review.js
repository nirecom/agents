"use strict";
// tests/skills/feature-3331-make-detail-plan-driver-review.js
// Tests: skills/make-detail-plan/scripts/make-detail-plan-driver.js, skills/make-detail-plan/scripts/make-detail-plan-driver/review.js, skills/make-detail-plan/scripts/make-detail-plan-driver/gate.js, bin/lib/skill-driver/planning.js
// Tags: TL2, make-detail-plan, skill-driver, directive-output, relay, run-line, plan-approval, scope:issue-specific, issue-3331, issue-3407
// #3331: /make-detail-plan after a review run (MD-c, MD-d, MD-e, MD-i of the plan) as driver output.
// TL3 gap (what this test does NOT catch):
// - A live session running codex through the printed wrapper command and handing its exit code back.
// - The CONFIRM_DETAIL permission dialog, and the model presenting the plan before it.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { trySettle } = require("../lib/pre-confirm-audit-settle");
const H = require("./feature-3331-drivers/harness");
const { make, gateLines } = require("./feature-3331-make-detail-plan-driver/world");

// The assumed API is written at the top of tests/skills/feature-3331-make-detail-plan-driver.js.
const D = make();
const { W, at, gate } = D;
after(W.cleanup);
const REVIEW = require("./feature-3331-make-detail-plan-driver/review-cases")(D);

caseBegin("MD-c-review-exit", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
REVIEW.exits();
caseEnd();
caseBegin("MD-d-assembly", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
REVIEW.assembly();
caseEnd();

caseBegin("MD-e-gate", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
// The gate may be asked again after every row but the last, so the rows share a session. None is approved.
let waiting;
for (const [action, reason, want] of [
  ["ask", "detail: CONFIRM_DETAIL=ON", "confirm"],
  ["audit-wait", "detail: CONFIRM_DETAIL=ON, pre-confirm-audit:unsettled", "wait"],
  ["audit-block", "detail: CONFIRM_DETAIL=ON, pre-confirm-audit:cap-reached", "stop"],
  ["audit-block", "detail: CONFIRM_DETAIL=ON, pre-confirm-audit:error", "stop"],
  ["none", "session-unresolved", "stop"],
  ["none", "no-confirm-gate-for-step:write_tests", "stop"],
  ["proceed", "outline: CONFIRM_OUTLINE=OFF", "stop"],
  ["ask", "write_tests: CONFIRM_TESTS=ON", "stop"],
  ["proceed", "detail: CONFIRM_DETAIL=ON", "blocked"],
  ["bogus", "detail: CONFIRM_DETAIL=ON", "blocked"],
  ["present-and-stop", "detail: CONFIRM_DETAIL=OFF, scope-change-detected", "stop"],
  ["audit-block", "detail: CONFIRM_DETAIL=ON, pre-confirm-audit:settled-block", "reprompt"],
]) {
  test(`MD-e: unapproved ${action} (${reason}) -> ${want}, no completion`, () => {
    const lines = gateLines(action, reason);
    waiting = waiting || D.gated();
    const r = gate(waiting, ...lines);
    H.assertAction(r, want);
    if (want === "reprompt") D.assertReprompt(r);
    D.noCompletion(r);
    assert.deepStrictEqual(r.cmds, [], r.show);
    assert.strictEqual(r.steps.some((s) => s.includes("<<WORKFLOW_CONFIRM_DETAIL:")), want === "confirm", r.show);
    if (want !== "confirm") assert.ok(!r.out.includes("<<WORKFLOW_CONFIRM_DETAIL:"), r.show);
    if (want === "blocked") return;
    D.assertRelayed(r, lines.slice(1, -1));
    assert.ok(r.kv.REASON.includes(reason), r.show);
  });
}
test("MD-e: with CONFIRM_DETAIL=OFF and no approval, proceed presents the plan and then completes the step", (t) => {
  const sid = D.gated();
  const { root } = D.run;
  const o = { root, env: { CLAUDE_CODE_SESSION_ID: sid } };
  // The gate reads the flag from this file only, never from the environment.
  const config = path.join(root, ".env");
  fs.writeFileSync(config, "CONFIRM_DETAIL=off\n");
  t.after(() => fs.rmSync(config, { force: true }));
  trySettle(sid, "detail", "CONTINUE");
  const real = W.spawn(process.execPath, [path.join(root, "bin", "workflow", "next-step"), "--session", sid, "--gate"], o);
  assert.strictEqual(real.kv.GATE_ACTION, "proceed", real.show);
  const r = at(sid, "gate", { lines: real.lines }, o);
  D.assertCompletion(r);
  const advance = r.lines.findIndex((l) => /^RUN=.*--advance/.test(l));
  const before = r.lines.slice(0, advance);
  assert.ok(before.some((l) => l.startsWith("STEP=")), `no presentation before the completion\n${r.show}`);
  assert.ok(before.some((l) => /bin\/plan-link\b.*--step detail\b/.test(H.fwd(l))), `no plan link before the completion\n${r.show}`);});
test("MD-e: only a recorded approval of this text completes the step, then records the branching", () => {
  const sid = D.gated();
  const approved = () => at(sid, "gate", { result: "approved" });
  gate(sid, ...gateLines("ask", "detail: CONFIRM_DETAIL=ON"));
  H.assertHalt(approved(), "blocked");
  D.approve(sid);
  D.assertCompletion(approved());
  fs.appendFileSync(D.plan(sid, "detail"), "\nChanged after the approval.\n");
  H.assertHalt(approved(), "blocked");
});
test("MD-e: an approved scope change reruns the gate with the flag, once", () => {
  const sid = D.gated();
  const approve = () => at(sid, "gate", { result: "scope-approved" });
  H.assertHalt(approve(), "blocked");
  gate(sid, ...gateLines("present-and-stop", "detail: CONFIRM_DETAIL=OFF, scope-change-detected"));
  const r = approve();
  H.assertAction(r, "run");
  assert.deepStrictEqual(D.named(r), [{ tool: "bin/workflow/next-step", args: ["--gate", "--scope-change-approved"] }]);
  H.assertHalt(approve(), "blocked");
});
test("MD-e: two revisions go back to the planner, the third stops", () => {
  const sid = D.gated();
  for (let i = 0; i < 2; i++) {
    D.assertReprompt(at(sid, "gate", { result: "revise" }));
    const again = D.redo(sid);
    H.assertAction(again, "run");
    assert.ok(!again.out.includes("--scope-change-approved"), again.show);
  }
  H.assertHalt(at(sid, "gate", { result: "revise" }), "stop");
});
caseEnd();

caseBegin("MD-i-review-pauses", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
REVIEW.pauses();
caseEnd();

caseBegin("MD-common-gate-input", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
test("MD-common: an unusable --input of the gate is blocked", () => {
  const sid = D.gated();
  H.assertHalt(at(sid, "gate", { input: path.join(W.tmp, "absent.txt") }), "blocked");
  H.assertHalt(gate(sid, ""), "blocked");
});
test("MD-common: the driver runs no review and completes no step itself", () => {
  D.wrapper.set({});
  const sid = D.gated();
  const before = W.workflowSteps(sid);
  D.approve(sid);
  D.assertCompletion(gate(sid, ...gateLines("proceed", "detail: CONFIRM_DETAIL=ON")));
  assert.strictEqual(W.workflowSteps(sid), before);
  assert.deepStrictEqual(D.wrapper.calls(), []);
});
caseEnd();
