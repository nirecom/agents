"use strict";
// Approval-wait reason for next-step (#2277 S14). A session that ran past an
// unapproved gated stage still has later steps recorded complete, so verdict.js
// asks here BEFORE its inconsistency scan: the answer is "re-present and wait
// for the user's approval", never an abort. Kept out of verdict.js for size.

const { hasCompletionEvidence } = require("../../../../hooks/workflow-state/evidence-resolver");
const {
  isApprovalGatedStep,
  evaluateCompletionApproval,
  confirmSentinelFor,
} = require("../../../../hooks/workflow-state/completion-approval");

// #2529: approved yet still pending because the glossary check is not complete. The recovery
// text is the per-code one record.js gives the completion refusal (SSOT).
function glossaryWaitFor(sid, step, state) {
  const { evaluateGlossaryCheck } = require("../../../../hooks/workflow-state/glossary-check/record");
  const v = evaluateGlossaryCheck(sid, step, state, {});
  if (v.ok) return null;
  const entry = state && state.steps && state.steps[step];
  const recorded = entry && entry.status === "complete"
    ? " " + step + " is already recorded complete: it reads complete again by itself once the check passes."
    : "";
  const hint = ("The " + step + " plan is approved but its glossary check is not complete (" + v.code + "): " +
    ((v.detail && v.detail.recovery) || "") + recorded).replace(/'/g, "");
  return { reason: v.code + ": " + step, hint };
}

// #2929: a confirmed plan whose file no longer is the confirmed version, or that a reset reopened
// with its CONFIRM gate off, completes again through its own skill.
function recompletionWaitFor(sid, step, state, verdict) {
  const { differsFromConfirmed, wasConfirmed, statusOf } = require("../../../../hooks/workflow-state/plan-impact/version-check");
  const complete = statusOf(state, step) === "complete";
  if (complete ? !differsFromConfirmed(sid, step, state) : !(wasConfirmed(state, step) && verdict.source === "confirm-flag-off")) return null;
  const why = complete ? "changed after its last confirmed version" : "was reopened, and its file alone does not complete it";
  return {
    reason: "plan-completion-again: " + step,
    hint: "The " + step + " plan " + why + ". Finish it through the named skill, review and audit included, and complete the " + step + " step again.",
  };
}

// approvalWaitFor(sid, currentStep, state) -> {reason, hint} | null.
// The hint is emitted inside single quotes, so it must contain none.
function approvalWaitFor(sid, currentStep, state) {
  try {
    if (!isApprovalGatedStep(currentStep)) return null;
    const verdict = evaluateCompletionApproval(sid, currentStep, state);
    const again = recompletionWaitFor(sid, currentStep, state, verdict);
    if (!hasCompletionEvidence(currentStep, sid, { state })) return again;
    if (verdict.approved) return again || glossaryWaitFor(sid, currentStep, state);
    const sentinel = confirmSentinelFor(currentStep);
    const hint =
      "The " + currentStep + " plan has no approval on record. Resume the named skill at its confirm " +
      "step only; do not re-run its planner or rewrite the plan. Re-present the current plan and end " +
      "that plan presentation turn with the plan-link line (bin/plan-link); when the turn-end prompt asks for it, " +
      "emit echo \"<<" + sentinel + ": {summary}>>\" alone. Otherwise emit it after the user replies with " +
      "approval. If the user denies or asks " +
      "for changes, revise the plan and wait for the fix to be approved.";
    return { reason: "awaiting-plan-approval: " + currentStep, hint };
  } catch (_e) {
    return null;
  }
}

module.exports = { approvalWaitFor };
