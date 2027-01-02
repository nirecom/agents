"use strict";
// tests/skills/feature-3331-drivers-workflow-outline-plan.js
// Tests: skills/make-outline-plan/scripts/make-outline-plan-driver.js, skills/make-outline-plan/scripts/make-outline-plan-driver/entry.js, skills/make-outline-plan/scripts/make-outline-plan-driver/planner.js, bin/lib/skill-driver/planner-loop.js
// Tags: TL2, make-outline-plan, skill-driver, directive-output, planner, upstream-copy, scope:issue-specific, issue-3331
// #3331: the driver of make-outline-plan from the entry to the review round. The review exits, the choice of
// the approach and the gate are in feature-3331-drivers-workflow-outline-gate.js.
// TL3 gap (what this test does NOT catch):
// - a live session that launches the planner and runs the printed commands
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { H, notDone, assertRuns } = require("./feature-3331-drivers-workflow/kit");
const { makeOutline, COPIED, OTHER, MARK } = require("./feature-3331-drivers-workflow/outline-kit");

const K = makeOutline();
const { W, at, plan, stubs, ready, started, draft, reply, assertReview, assertReprompt } = K;
after(W.cleanup);

// Assumed API (--at <point>):
//   start [--result <basename>]  premise and intent file; judge with JUDGE_POINT=outline-skip, or ask_user, abort, stop.
//   skip --result true|false     the outline-skip verdict; false: launch-planner with MODEL= and SIGNALS=, or
//                                judge with JUDGE_POINT=complexity-judge when no evaluation is stored.
//   model --result <alias>       the model that judge gave; launch-planner.
//   draft --input <file>         the planner's reply. NEEDS_RESEARCH: invoke deep-research, at most twice.
//                                SINGLE_APPROACH_JUSTIFIED: write-outline, then --at written. Otherwise the driver
//                                assembles and checks OUTLINE_MD: run (the review wrapper), reprompt, ask_user or stop.
//   written                      the main conversation wrote OUTLINE_MD; the same assembly and check.
//   copy --result keep|revise    the answer about the copied lines.
const claims = (verdict) => `# Survey\n\n## Verified Claims\n- claim: the gate exists\n  verdict: ${verdict}\n  evidence: hooks/x.js:1\n`;
const survey = (sid, name, verdict) => fs.writeFileSync(plan(sid, `survey-${name}`), claims(verdict));
const cleared = () => { for (const f of fs.readdirSync(W.plansDir)) fs.rmSync(path.join(W.plansDir, f), { recursive: true }); };
const other = (name) => fs.writeFileSync(path.join(W.plansDir, `${name}-intent.md`), "# Intent\n");

function assertEntered(r, intent) {
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.JUDGE_POINT, "outline-skip");
  assertRuns(r, [MARK]);
  assert.strictEqual(H.fwd(r.kv.INTENT_MD), H.fwd(intent));
  assert.strictEqual(H.fwd(r.kv.OUTLINE_MD), H.fwd(intent).replace(/-intent\.md$/, "-outline.md"));
}

caseBegin("outline-premise", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("a contradicted claim aborts with the claim and leaves research open", () => {
  for (const name of ["code", "history"]) {
    const sid = ready();
    for (const n of ["code", "history"]) survey(sid, n, n === name ? "contradicted" : "holds");
    const r = at(sid, "start");
    H.assertHalt(r, "abort");
    assert.strictEqual(r.kv.CLAIM, `survey-${name}: the gate exists`, r.show);
  }
});
test("holding claims and missing surveys both go on to the skip judgement", () => {
  const sid = ready();
  assertEntered(at(sid, "start"), plan(sid, "intent"));
  for (const n of ["code", "history"]) survey(sid, n, "holds");
  assertEntered(at(sid, "start"), plan(sid, "intent"));
});
test("a skipped research step is not checked for contradictions", () => {
  const sid = ready();
  survey(sid, "code", "contradicted");
  const WS = require(path.join(H.ROOT, "hooks", "workflow-state"));
  WS.markStep(sid, "research", "skipped", { skip_reason: "fixture reason" });
  assertEntered(at(sid, "start"), plan(sid, "intent"));
});
caseEnd();

caseBegin("outline-intent-select", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("the session's own intent wins; the only other one is used without a question", () => {
  const sid = ready();
  other("aaa");
  assertEntered(at(sid, "start"), plan(sid, "intent"));
  cleared();
  other("aaa");
  assertEntered(at(sid, "start"), path.join(W.plansDir, "aaa-intent.md"));
});
test("several intents are a question, and the answer resumes with that file", () => {
  const sid = ready();
  cleared();
  other("aaa");
  other("bbb");
  const r = at(sid, "start");
  H.assertAsk(r, "make-outline-plan.intent-select");
  assert.ok(["aaa", "bbb"].every((n) => decodeURIComponent(r.kv.OPTIONS_DISPLAY).includes(`${n}-intent.md`)));
  assert.deepStrictEqual(r.cmds, []);
  assertEntered(at(sid, "start", { result: "bbb-intent.md" }), path.join(W.plansDir, "bbb-intent.md"));
});
test("an answer that names no intent of the plans dir exits 2", () => {
  const sid = ready();
  for (const result of ["ccc-intent.md", "../aaa-intent.md", `${sid}-outline.md`]) {
    const r = at(sid, "start", { result });
    assert.strictEqual(r.code, 2, r.show);
    assert.strictEqual(r.out, "");
  }
});
test("no intent at all aborts, with research settled first", () => {
  const sid = ready();
  cleared();
  const r = at(sid, "start");
  H.assertAction(r, "abort");
  assert.ok(r.kv.REASON);
  assertRuns(r, [MARK]);
});
test("an outline path that cannot be resolved stops", () => {
  H.assertHalt(at(ready(), "start", {}, { env: { WORKFLOW_PLANS_DIR: "relative/dir" } }), "stop");
});
caseEnd();

caseBegin("outline-launch-planner", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("SKIP=true goes to the detail-skip judgement without a planner", () => {
  const sid = ready();
  at(sid, "start");
  const r = at(sid, "skip", { result: "true" });
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.JUDGE_POINT, "detail-skip");
  notDone(r);
});
test("SKIP=false launches the planner with the stored model and signals", () => {
  for (const signals of ["S2-architecture", ""]) {
    const sid = ready();
    K.evaluated(sid, signals);
    at(sid, "start");
    const r = at(sid, "skip", { result: "false" });
    H.assertAction(r, "launch-planner");
    assert.strictEqual(r.kv.MODEL, K.modelOf(sid, "outline"));
    assert.strictEqual(r.kv.SIGNALS, signals || "none");
    notDone(r);
  }
});
test("without a stored evaluation the level is judged, never assumed, and the answer launches the planner", () => {
  const sid = ready();
  at(sid, "start");
  const r = at(sid, "skip", { result: "false" });
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.JUDGE_POINT, "complexity-judge");
  assert.ok(!("MODEL" in r.kv), r.show);
  const launch = at(sid, "model", { result: "opus" });
  H.assertAction(launch, "launch-planner");
  assert.strictEqual(launch.kv.MODEL, "opus");
});
caseEnd();

caseBegin("outline-planner-reply", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("a draft is assembled from the intent, checked, and sent to one review round", () => {
  const sid = started();
  stubs.assembly.set({});
  assertReview(draft(sid), sid);
  assert.deepStrictEqual(stubs.assembly.calls().map((c) => c.map(H.fwd)),
    [["--source-kind", "intent", ...["intent", "outline", "outline"].map((l) => H.fwd(plan(sid, l)))]]);});
test("a single approach is written by the main conversation, then takes the same way", () => {
  const sid = started();
  const r = reply(sid, "SINGLE_APPROACH_JUSTIFIED: only one component can own it");
  H.assertAction(r, "write-outline");
  assert.strictEqual(H.fwd(r.kv.OUTLINE_MD), H.fwd(plan(sid, "outline")));
  assert.strictEqual(r.steps.filter((s) => s.includes("## Delivery plan") && s.includes("DELIVERY_PLAN:")).length, 1, r.show);
  notDone(r);
  assertReview(draft(sid, "The only approach.", "written"), sid);
});
test("research runs twice; the third request is a question that shows the count and the open point", () => {
  const sid = started();
  for (const n of [1, 2]) {
    const r = reply(sid, "NEEDS_RESEARCH", "skill: deep-research", `question: open point ${n}`, "reason: fixture");
    H.assertAction(r, "invoke");
    assert.strictEqual(r.kv.NEXT_SKILL, "deep-research");
    assert.strictEqual(H.fwd(r.kv.OUTLINE_MD), H.fwd(plan(sid, "outline")), r.show);
  }
  const r = reply(sid, "NEEDS_RESEARCH", "skill: deep-research", "question: open point 3", "reason: fixture");
  H.assertAsk(r, "make-outline-plan.research-cap");
  const question = decodeURIComponent(r.kv.QUESTION);
  assert.ok(/\b2\b/.test(question) && question.includes("open point 3"), question);
  assert.deepStrictEqual(r.cmds, [], r.show);
});
test("an empty reply is not taken as a draft", () => {
  H.assertHalt(at(started(), "draft", { input: "" }), "blocked");
});
caseEnd();

caseBegin("outline-assembly-retry", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("the first failed assembly goes back to the planner, the second one stops", () => {
  const sid = started();
  stubs.assembly.set({ exit: 1, stderr: "assemble: no Issues section\n" });
  const r = draft(sid);
  assertReprompt(sid, r);
  assert.ok(r.out.includes("assemble: no Issues section"), r.show);
  H.assertHalt(draft(sid), "stop");
  stubs.assembly.set({});
});
test("a re-assembly that works goes on to the review", () => {
  const sid = started();
  stubs.assembly.set({ exit: 1, stderr: "assemble: fixture\n" });
  assertReprompt(sid, draft(sid));
  stubs.assembly.set({});
  assertReview(draft(sid), sid);
});
caseEnd();

caseBegin("outline-upstream-copy", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("a copied line goes back to the planner with that line and without a review", () => {
  const sid = started();
  const r = draft(sid, COPIED);
  assertReprompt(sid, r);
  assert.ok(r.out.includes(COPIED), r.show);
  assertReview(draft(sid, "Written anew."), sid);
});
test("another copied line on the next draft is a new finding, not the same one twice", () => {
  const sid = started();
  assertReprompt(sid, draft(sid, COPIED));
  assertReprompt(sid, draft(sid, OTHER));
});
test("the same line twice in a row is a question; keep reviews it, and keeps it accepted", () => {
  const sid = started();
  assertReprompt(sid, draft(sid, COPIED));
  const r = draft(sid, COPIED);
  H.assertAsk(r, "upstream-copy.accept-unfixed");
  assert.deepStrictEqual(r.cmds, []);
  assertReview(at(sid, "copy", { result: "keep" }), sid);
  assertReview(draft(sid, COPIED), sid);
  assertReprompt(sid, draft(sid, OTHER));
});
test("the same line twice in a row, not kept, goes back to the planner", () => {
  const sid = started();
  draft(sid, COPIED);
  draft(sid, COPIED);
  assertReprompt(sid, at(sid, "copy", { result: "revise" }));
});
test("a check that cannot read the outline stops", () => {
  const sid = started();
  fs.rmSync(plan(sid, "outline"), { force: true });
  H.assertHalt(at(sid, "written"), "stop");
});
caseEnd();

caseBegin("outline-driver-common", "skills/make-outline-plan/scripts/make-outline-plan-driver.js");
test("argument errors exit 2 with nothing on stdout", () => {
  const good = ["--at", "start", "--session", "sid-usage"];
  H.assertUsage(K.run, good, [["--at", "start"], ["--at", "skip", "--session", "s", "--result", "maybe"],
    ["--at", "skip", "--session", "s"], ["--at", "copy", "--session", "s", "--result", "x"]]);
});
test("a point without a usable state or input is blocked", () => {
  K.blockedStates("outline", started, "skip", { result: "false" }, "draft", "");
});
test("the driver settles no workflow step itself", () => {
  const sid = ready();
  const before = W.workflowSteps(sid);
  K.evaluated(sid, "S2-architecture");
  at(sid, "start");
  at(sid, "skip", { result: "false" });
  draft(sid);
  assert.strictEqual(W.workflowSteps(sid), before);
});
caseEnd();
