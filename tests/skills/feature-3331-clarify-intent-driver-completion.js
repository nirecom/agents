"use strict";
// tests/skills/feature-3331-clarify-intent-driver-completion.js
// Tests: skills/clarify-intent/scripts/clarify-intent-driver.js, skills/clarify-intent/scripts/clarify-intent-driver/completion.js, skills/clarify-intent/scripts/clarify-intent-driver/gate.js
// Tags: TL2, clarify-intent, skill-driver, confirm-gate, not-do, completion-token, scope:issue-specific, issue-3331
// #3331: /clarify-intent from the confirm gate to the end (CI-g..CI-n without CI-l of the plan) as driver output.
// TL3 gap (what this test does NOT catch):
// - The CONFIRM_INTENT permission dialog, the Jev judgment and the model following the printed directives in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const H = require("./feature-3331-drivers/harness");
const { makeFlow } = require("./feature-3331-clarify-intent-driver/flow");

// The assumed API is written at the top of tests/skills/feature-3331-clarify-intent-driver.js.
const W = H.makeWorld();
after(W.cleanup);
const F = makeFlow(W);
const completionCases = require("./feature-3331-clarify-intent-driver/completion-cases")(F, W);

caseBegin("CI-m-confirm-gate", "skills/clarify-intent/scripts/clarify-intent-driver.js");
completionCases.gate();
caseEnd();

caseBegin("CI-m-revision", "skills/clarify-intent/scripts/clarify-intent-driver.js");
completionCases.revise();
caseEnd();

caseBegin("CI-g-not-do-issues", "skills/clarify-intent/scripts/clarify-intent-driver.js");
completionCases.notDo();
caseEnd();

caseBegin("CI-h-i-k-n-completion-tokens", "skills/clarify-intent/scripts/clarify-intent-driver.js");
completionCases.tokens();
caseEnd();

caseBegin("CI-j-completion-questions", "skills/clarify-intent/scripts/clarify-intent-driver.js");
completionCases.recovery();
caseEnd();

caseBegin("CI-common-no-side-effect", "skills/clarify-intent/scripts/clarify-intent-driver.js");
test("CI common: the driver itself completes no step, changes no issue and edits no intent", () => {
  W.gh.resetCalls();
  const sid = F.written(["#12", "#34"]);
  const [steps, intent] = [W.workflowSteps(sid), fs.readFileSync(F.plan(sid, "intent"), "utf8")];
  F.at("gate", sid);
  F.at("gate", sid, { result: "revised", input: "note" });
  F.at("completion", sid, { input: "#34\n" });
  for (const text of ["CLOSED:12", "CREATED:77", "PROCEED"]) F.token(sid, text);
  assert.strictEqual(W.workflowSteps(sid), steps);
  assert.strictEqual(fs.readFileSync(F.plan(sid, "intent"), "utf8"), intent);
  assert.deepStrictEqual(W.gh.calls().map((c) => c.args.slice(0, 2)).filter(([, verb]) => !["view", "list"].includes(verb)), []);
});
caseEnd();
