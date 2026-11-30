"use strict";
// #3170 S3-3 cases for decideAuditGate: at the cap the audit-block guidance names the stage form
// (`WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: <stage> <reason>`) and never the released run id; a
// terminal last run also shows its verdict and finding summary. judgeStage is stubbed (TL1).
// Called from ../feature-2873-cap-confirm-acceptance.js, which owns the case markers.
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const GM = require(path.join(ROOT, "bin/workflow/lib/next-step/gate-mode.js"));
const { rowFor } = require(path.join(ROOT, "hooks/workflow-state/plan-step-table"));
const ROW = Object.assign({ step: "outline" }, rowFor("outline"));
const RUN = "run-0007";
const STAGE_FORM = "WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: outline";

// decide(j) -> the gate answer for judgment j at action ask, the CONFIRM cap path closed (isCap false).
async function decide(j) {
  const calls = { arm: 0 };
  const deps = {
    sid: "f3170-stage-form", step: "outline", ctx: {},
    judgeStage: () => j,
    armStage: () => { calls.arm += 1; return { ok: false, reason: "stub" }; },
    acceptedOnError: () => ({ accepted: false, runId: null }),
    isCapConfirmAcceptable: () => false,
  };
  const r = (await GM.decideAuditGate(ROW, "ask", deps)) || {};
  return { r, hint: String(r.hint || ""), calls };
}

async function terminalBlockGuidesToStageForm() {
  const { r, hint, calls } = await decide({ state: "cap-reached", runId: RUN, verdict: "BLOCK", summary: "stub finding: X is unhandled", lastTerminal: true });
  assert.strictEqual(r.action, "audit-block");
  assert.strictEqual(calls.arm, 0);
  assert.ok(hint.includes(STAGE_FORM), `stage form missing: ${hint}`);
  assert.ok(hint.includes("BLOCK"), `verdict missing: ${hint}`);
  assert.ok(hint.includes("stub finding: X is unhandled"), `summary missing: ${hint}`);
}

async function noRunIdInCapGuidance() {
  const { hint } = await decide({ state: "cap-reached", runId: RUN, verdict: "BLOCK", summary: "s", lastTerminal: true });
  assert.ok(!hint.includes(RUN), `run id shown: ${hint}`);
}

async function releasedLastRunGuidesToStageForm() {
  const { r, hint } = await decide({ state: "cap-reached", runId: RUN, verdict: null, summary: null, lastTerminal: false });
  assert.strictEqual(r.action, "audit-block");
  assert.ok(hint.includes(STAGE_FORM), `stage form missing: ${hint}`);
  assert.ok(!hint.includes(RUN), `released run id shown: ${hint}`);
}

async function belowCapBlockKeepsRunIdForm() {
  const { r, hint } = await decide({ state: "settled-block", runId: RUN, verdict: "BLOCK", summary: "s" });
  assert.strictEqual(r.action, "audit-block");
  assert.ok(hint.includes(`WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: ${RUN}`), `run-id form missing: ${hint}`);
  assert.ok(!hint.includes(STAGE_FORM), `stage form shown below the cap: ${hint}`);
}

module.exports = { terminalBlockGuidesToStageForm, noRunIdInCapGuidance, releasedLastRunGuidesToStageForm, belowCapBlockKeepsRunIdForm };
