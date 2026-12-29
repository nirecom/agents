"use strict";
// hooks/workflow-state/record-step-verdict/repeat.js — a re-issued --advance (#1644, #2529, #2929).
// Returning before the write keeps it from re-firing the workflow_init downstream reset or
// overwriting an A-4 verdict record-skip-verdict has since resolved. Advance gate only: the other
// gates re-write, so a NOT_NEEDED sentinel with a new reason still replaces the recorded one.
// "Already complete" is the EFFECTIVE view: a gated step that view reopens is refused here, because
// the write boundaries judge only a transition INTO complete.

const { readState } = require("../../workflow-state");
const { isApprovalGatedStep } = require("../completion-approval");
const { recordedCompleteRefusalOf } = require("../completion-refusal");

// repeatOf(sessionId, step, status, entry) -> null (write it) | { already: true } | { refusal }.
// A plan whose content changed is written: that write confirms the new version.
function repeatOf(sessionId, step, status, entry) {
  if (!entry || entry.status !== status) return null;
  if (status !== "complete" || !isApprovalGatedStep(step)) return { already: true };
  let refusal = null;
  try { refusal = recordedCompleteRefusalOf(sessionId, step, readState(sessionId), {}); } catch (_) { refusal = null; }
  if (!refusal) return { already: true };
  return refusal.code === "plan-version-changed" ? null : { refusal };
}

module.exports = { repeatOf };
