"use strict";
// #3143 S8: the answer next-step gives for a step held at the reentry limit, shared by the normal
// mode (ACTION=blocked) and --gate (GATE_ACTION=audit-block). No quote characters: both writers wrap
// the hint in quotes.

const REASON = "reentry-limit";

function approvalHint(step) {
  return step + " reached the reentry limit. Run bin/accept-approval-dialog --session <sid> --step " + step +
    " --accept reentry-approval and show its dialog with AskUserQuestion; on approval read the seq with" +
    " --latest, emit: echo <<WORKFLOW_REENTRY_APPROVED_" + step + ": answer=<seq>>> and re-run next-step." +
    " Otherwise stop and report.";
}

// heldVerdict(state, step) -> {reason, hint} | null. A read failure answers null (fail-open on navigation).
function heldVerdict(state, step) {
  if (!step || !state || !Array.isArray(state.events)) return null;
  try {
    const { isReentryHeld } = require("../../../../hooks/workflow-state/reentry");
    return isReentryHeld(state.events, step) ? { reason: REASON, hint: approvalHint(step) } : null;
  } catch (_e) {
    return null;
  }
}

module.exports = { heldVerdict, approvalHint, REASON };
