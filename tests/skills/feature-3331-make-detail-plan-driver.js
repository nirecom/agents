"use strict";
// tests/skills/feature-3331-make-detail-plan-driver.js
// Tests: skills/make-detail-plan/scripts/make-detail-plan-driver.js, skills/make-detail-plan/scripts/make-detail-plan-driver, bin/lib/skill-driver/planner-loop.js
// Tags: TL2, make-detail-plan, skill-driver, directive-output, relay, run-line, retry-cap, scope:issue-specific, issue-3331, issue-3407
// #3331: /make-detail-plan up to the review (MD-a, b, f, g, h, j; #3407: k, l); the rest is in the -review file.
// TL3 gap (what this test does NOT catch):
// - A live session launching the planner with the printed model and handing its reply back.
// - A real planner writing DETAIL_MD itself and replying with one line.
// - The research, malformed-reply and copied-line questions shown as real AskUserQuestion dialogs.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { modelForLevel } = require(path.join(H.ROOT, "hooks", "lib", "role-model"));
const { make, gateLines, LIGHT } = require("./feature-3331-make-detail-plan-driver/world");

// Assumed API; every call takes --session <sid>, every planner launch or re-prompt prints MODEL=.
//   start -> launch-planner | judge | run (skip) | stop.  model --result <alias> -> launch-planner.
//   draft --input <planner reply>: reads DETAIL_MD, never writes it -> run (the review) | reprompt | invoke
//     deep-research | ask_user | stop.  written: the same check, for a plan the main conversation wrote.
//   check-draft --result keep|revise.  check-copy --result keep|revise.  research --result approve|answer|scope.
//   exit --result <wrapper rc> [--input <stdout of review-loop-upstream list>]: the block of
//     codex-review-loop-next-action; 0 also assembles, then run (the gate); 6 and 8 -> ask_user.
//   assemble: once the user accepted the HIGHs of exit 6.
//   gate --input <stdout of next-step --gate> | --result revise|approved|scope-approved.
const D = make();
const { W, at, draft } = D;
after(W.cleanup);
const PLANNER = require("./feature-3331-make-detail-plan-driver/planner-cases")(D);

caseBegin("MD-a-form-and-model", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
for (const [form, want] of [[LIGHT, "light"], [null, "full"]]) {
  test(`MD-a: the ${want} form and the recorded model reach the planner`, () => {
    const sid = W.session("detail");
    if (form) D.WS.recordSkipJudgment(sid, "detail", form, "jev");
    D.WS.recordComplexityEvaluation(sid, ["S2-architecture"]);
    const r = at(sid, "start");
    H.assertAction(r, "launch-planner");
    assert.strictEqual(r.kv.DETAIL_FORM, want);
    assert.strictEqual(r.kv.MODEL, modelForLevel("high"));
    for (const leaf of ["intent", "outline", "detail"]) assert.ok(D.mentions(r, D.plan(sid, leaf)), `${leaf}\n${r.show}`);
  });
}
// The driver does not read the outline's section: both ways are printed and the main conversation takes one.
for (const [name, section] of [["with", "\n## Delivery plan\n\nfixture delivery\n"], ["without", ""]]) {
  test(`MD-a: an outline ${name} a Delivery plan gives the line to show for either way, before the launch`, () => {
    const sid = W.session("detail");
    D.WS.recordComplexityEvaluation(sid, []);
    fs.appendFileSync(D.plan(sid, "outline"), section);
    const r = at(sid, "start");
    H.assertAction(r, "launch-planner");
    const order = ["Delivery plan (from outline stage):", "Delivery plan: (not surfaced from outline", "Launch detail-planner"]
      .map((w) => r.steps.findIndex((s) => s.includes(w)));
    assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], `${order}\n${r.show}`);
  });
}
test("MD-a: without a recorded model the complexity is judged, and the answer is used", () => {
  for (const model of ["opus", "haiku"]) {
    const sid = W.session("detail");
    const r = at(sid, "start");
    H.assertAction(r, "judge");
    assert.ok(r.steps.some((s) => ["skills/_shared/jev-two-stage-judge.md", "complexity-judge"].every((w) => s.includes(w))), r.show);
    const launched = at(sid, "model", { result: model });
    H.assertAction(launched, "launch-planner");
    assert.strictEqual(launched.kv.MODEL, model);
  }
});
caseEnd();

caseBegin("MD-b-upstream-copy", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.copy();
caseEnd();
caseBegin("MD-f-research-cap", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.research();
caseEnd();
caseBegin("MD-g-malformed-cap", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.malformed();
caseEnd();
caseBegin("MD-h-copy-twice", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.copyTwice();
caseEnd();
caseBegin("MD-k-plan-file", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.planFile();
caseEnd();
caseBegin("MD-l-written", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
PLANNER.written();
caseEnd();

caseBegin("MD-j-paths-and-skip", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
test("MD-j: an unresolvable detail path stops", () => {
  H.assertHalt(at(W.session("detail"), "start", {}, { env: { WORKFLOW_PLANS_DIR: "relative/plans" } }), "stop");
});
test("MD-j: a missing intent or outline is left out and planning goes on", () => {
  for (const gone of [["intent"], ["outline"], ["intent", "outline"]]) {
    const sid = W.session("detail");
    D.WS.recordComplexityEvaluation(sid, []);
    gone.forEach((leaf) => fs.rmSync(D.plan(sid, leaf)));
    const r = at(sid, "start");
    H.assertAction(r, "launch-planner");
    for (const leaf of ["intent", "outline"]) assert.strictEqual(D.mentions(r, D.plan(sid, leaf)), !gone.includes(leaf), r.show);
  }
});
test("MD-j: a skip judgment prints only the skip sentinel", () => {
  const sid = W.session("detail");
  D.WS.recordSkipJudgment(sid, "detail", { sd_single_approach: true, sd_no_open_decision: true }, "jev");
  const r = at(sid, "start");
  H.assertAction(r, "run");
  assert.deepStrictEqual(D.tools(r), ["echo"], r.show);
  assert.match(r.runs[0], /^echo "<<WORKFLOW_DETAIL_NOT_NEEDED: [^>]{3,}>>"$/);
});
caseEnd();

caseBegin("MD-common-arguments-and-state", "skills/make-detail-plan/scripts/make-detail-plan-driver.js");
test("MD-common: argument errors exit 2", () => {
  const S = ["--session", "sid-usage"];
  H.assertUsage(D.run, ["--at", "model", "--result", "opus", ...S], [["--at", "start"], ["--at", "exit", "--result", "-1", ...S],
    ["--at", "written", "--input", __filename, ...S], ["--at", "written", "--result", "keep", ...S],
    ...["model", "draft", "check-draft", "check-copy", "research", "exit", "gate"].map((p) => ["--at", p, ...S]),
    ...["model", "check-draft", "check-copy", "research", "exit", "gate"].map((p) => ["--at", p, "--result", "bogus", ...S])]);
});
const LATER = [["model", { result: "opus" }], ["check-draft", { result: "keep" }], ["check-copy", { result: "keep" }],["research", { result: "approve" }], ["exit", { result: "0" }],
  ["assemble", {}], ["gate", { result: "approved" }], ["gate", { lines: gateLines("ask", "detail: CONFIRM_DETAIL=ON") }]];
test("MD-common: every later point is blocked without state, over broken state and before its turn", () => {
  const broken = D.reviewed();
  W.breakControl(broken);
  for (const sid of [W.session("detail"), broken]) {
    H.assertHalt(draft(sid), "blocked");
    H.assertHalt(at(sid, "written"), "blocked");
    for (const [point, a] of LATER) H.assertHalt(at(sid, point, a), "blocked");
  }
  const early = D.started();
  for (const [point, a] of LATER) H.assertHalt(at(early, point, a), "blocked");
});
test("MD-common: an unusable --input of the planner reply is blocked", () => {
  const sid = D.started();
  H.assertHalt(at(sid, "draft", { input: path.join(W.tmp, "absent.txt") }), "blocked");
  D.writePlan(sid);
  H.assertHalt(D.reply(sid, ""), "blocked");
  D.assertReview(draft(sid));
});
caseEnd();
