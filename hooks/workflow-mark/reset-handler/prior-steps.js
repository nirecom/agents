"use strict";
// hooks/workflow-mark/reset-handler/prior-steps.js — what a RESET_FROM does to the steps before its
// target (#2709, #3038). A gated prior step needs a verified approval or a trusted skip; a skipped
// prior step keeps its skip when the skip is allowed (a trusted gated skip, or a non-gated step in
// the session's skippable set) and every other prior step is re-asserted complete. A skip outside the
// skippable set refuses the reset: promoting it to complete would pass a step nobody ran.

const { VALID_STEPS, getSkippableSteps } = require("../../workflow-state");
const {
  APPROVAL_GATED_STEPS, UnapprovedCompletionError, evaluateCompletionApproval, recoveryFor,
} = require("../../workflow-state/completion-approval");
const { isTrustedSkip, untrustedSkipExits } = require("../../workflow-state/trusted-skip");

class PriorStepNotSkippableError extends Error {
  constructor(step) {
    super(`prior-step-not-skippable: ${step}`);
    this.name = "PriorStepNotSkippableError";
    this.step = step;
  }
}

const rawOf = (state, step) => (((state && state.steps) || {})[step] || {}).status;
const exitText = (sid, step, state) => `Exits: ${untrustedSkipExits(sid, step, state).join("; or ")}.`;

// Approving the rollback is not approving the plans it re-completes (#2709): every gated step before
// the target must hold a verified approval or a trusted skip, whatever its current status — a complete
// step whose artifact changed since approval is refused too. Throws UnapprovedCompletionError for the
// first one that does not; an untrusted skip and a table-skip name only the exits that hold (#3038).
function assertPriorGatesApproved(sessionId, fromStep, state, repoDir) {
  const fromIndex = VALID_STEPS.indexOf(fromStep);
  for (const step of APPROVAL_GATED_STEPS) {
    if (VALID_STEPS.indexOf(step) >= fromIndex) continue;
    const raw = rawOf(state, step);
    const trust = raw === "skipped" ? isTrustedSkip(state.events, step) : null;
    if (trust && trust.trusted) continue;
    const verdict = evaluateCompletionApproval(sessionId, step, state);
    if (verdict.approved) continue;
    if (trust) {
      throw new UnapprovedCompletionError(step, verdict.code, `The skip is not trusted: ${trust.why}. ${exitText(sessionId, step, state)}`);
    }
    if (raw === "pending" && isTableSkip(state, sessionId, step, repoDir)) {
      throw new UnapprovedCompletionError(step, verdict.code,
        `${step} is skipped by the session profile, not by a recorded skip. ${exitText(sessionId, step, state)}`);
    }
    throw new UnapprovedCompletionError(step, verdict.code, recoveryFor(step));
  }
}

function isTableSkip(state, sid, step, repoDir) {
  const { resolveSessionProfile } = require("../../workflow-state/session-profile");
  const { effectiveStatus } = require("../../workflow-state/effective-state");
  return effectiveStatus(step, "pending", resolveSessionProfile(state, sid, { repoDir })) === "skipped";
}

// priorStepEvents(sid, fromStep, view, events, origin) -> the complete re-assertions of the prior steps.
// A kept skip gets no event; a skip outside the skippable set throws PriorStepNotSkippableError.
function priorStepEvents(sid, fromStep, view, events, origin) {
  const fromIndex = VALID_STEPS.indexOf(fromStep);
  let skippable = null;
  const out = [];
  for (const step of VALID_STEPS.slice(0, fromIndex)) {
    if (rawOf(view, step) === "skipped") {
      if (APPROVAL_GATED_STEPS.includes(step)) {
        if (isTrustedSkip(events, step).trusted) continue;
      } else {
        if (skippable === null) skippable = getSkippableSteps(sid);
        if (!skippable.includes(step)) throw new PriorStepNotSkippableError(step);
        continue;
      }
    }
    out.push({ kind: "step_status", step, status: "complete", provenance: "declared", origin });
  }
  return out;
}

module.exports = { PriorStepNotSkippableError, assertPriorGatesApproved, priorStepEvents };
