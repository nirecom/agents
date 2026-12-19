"use strict";
// #3143 S8: the answer next-step gives for a step held at the reentry limit, shared by the normal
// mode (ACTION=blocked) and --gate (GATE_ACTION=audit-block). No quote characters: both writers wrap
// the hint in quotes. #3267 S10: the hint is the held guidance (exits that apply now, open concerns,
// changes after the last review, the reentry note) folded into one line.

const REASON = "reentry-limit";

function approvalHint(step) {
  const { acceptSentinelHint } = require("../../../../hooks/workflow-state/reentry/accept-gate");
  const procedure = acceptSentinelHint("reentry-approval", step, { overLimit: true, noQuotes: true });
  return step + " reached the reentry limit. For one more round, " + procedure +
    ". Then re-run next-step. Otherwise stop and report.";
}

// guidanceHint(state, step) -> the held guidance as one line; approvalHint when it cannot be built.
function guidanceHint(state, step) {
  try {
    const { heldGuidance } = require("../../../lib/codex-review-loop/held-guidance");
    const g = heldGuidance({ sid: state.session_id || null, step, view: state, repo: process.cwd(), oneLine: true });
    if (g && g.includes("kind=reentry-approval")) return g + " / Then re-run next-step. Otherwise stop and report.";
  } catch (_e) {
    // fall through to the fixed hint
  }
  return approvalHint(step);
}

// heldVerdict(state, step) -> {reason, hint} | null. A read failure answers null (fail-open on navigation).
function heldVerdict(state, step) {
  if (!step || !state || !Array.isArray(state.events)) return null;
  let held;
  try {
    const { isReentryHeld } = require("../../../../hooks/workflow-state/reentry");
    held = isReentryHeld(state.events, step);
  } catch (_e) {
    return null;
  }
  return held ? { reason: REASON, hint: guidanceHint(state, step) } : null;
}

module.exports = { heldVerdict, approvalHint, REASON };
