#!/usr/bin/env node
// tests/hooks/feature-2820-plan-step-names.js
// Tests: hooks/workflow-state/plan-step-table.js, hooks/lib/confirm-sentinel.js
// Tags: TL2, hooks, confirm-plan, sentinel, workflow-step, plan-artifact-name, scope:issue-specific
// TL3 gap: the host's own matching of the echo against settings.json; mitigated by
// bin/check-verification-gate.sh (category: hook-registration).
// #2820: the plan file is named by the plan artifact, the CONFIRM sentinel parses to the workflow step.
"use strict";

const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => restore());

const PST = require("../../hooks/workflow-state/plan-step-table");
const CS = require("../../hooks/lib/confirm-sentinel");
const echo = (name) => `echo "<<WORKFLOW_CONFIRM_${name}: approve the plan>>"`;

caseBegin("plan-artifact-names-derived-from-the-step-table", "hooks/workflow-state/plan-step-table.js");
test("PLAN_ARTIFACT_NAMES is the suffix column of the step table", () => {
  assert.deepEqual(PST.PLAN_ARTIFACT_NAMES, Object.values(PST.PLAN_STEP_TABLE).map((r) => r.suffix));
  assert.deepEqual(PST.PLAN_ARTIFACT_NAMES, ["intent", "outline", "detail"]);
});
caseEnd();

caseBegin("parse-sentinel-returns-the-step", "hooks/lib/confirm-sentinel.js");
const COMMANDS = {
  "intent with a reason": [echo("INTENT"), "clarify_intent"],
  "outline with a reason": [echo("OUTLINE"), "outline"],
  "detail with a reason": [echo("DETAIL"), "detail"],
  "bare intent": ['echo "<<WORKFLOW_CONFIRM_INTENT>>"', "clarify_intent"],
  "detail inside a compound command": [`cd /tmp && ${echo("DETAIL")}`, "detail"],
  "misspelled name": [echo("INTENTS"), null],
  "another workflow sentinel": ['echo "<<WORKFLOW_COMPLETE_CLARIFY_INTENT>>"', null],
  "no sentinel": ["echo hello", null],
  "empty command": ["", null],
  "undefined command": [undefined, null],
};
for (const [what, [command, step]] of Object.entries(COMMANDS)) {
  test(`parseSentinel: ${what} -> ${step}`, () => {
    assert.deepEqual(CS.parseSentinel(command), step && { step });
  });
}
test("CONFIRM_STEP_PATTERNS lists the 3 plan steps, and confirm-checkpoint uses the same parser", () => {
  assert.deepEqual(CS.CONFIRM_STEP_PATTERNS.map((p) => p.step), ["clarify_intent", "outline", "detail"]);
  assert.equal(require("../../hooks/confirm-checkpoint").parseSentinel, CS.parseSentinel);
});
caseEnd();
