"use strict";
// Handles <<WORKFLOW_REENTRY_APPROVED_<step>: {reason}>> (#3143): the user approved one more round
// of a step held at the reentry limit, so a reentry_approval is appended. Nothing is written for a
// step that is not held.

const ORIGIN = "reentry-approval-sentinel";

// recordReentryApproval(sid, step, reason) -> true when appended, false when step was not held.
function recordReentryApproval(sessionId, step, reason) {
  const { appendEvents } = require("../workflow-state/state-io/events");
  const { isReentryHeld } = require("../workflow-state/reentry");
  let wrote = false;
  appendEvents(sessionId, (events) => {
    if (!isReentryHeld(events, step)) return [];
    wrote = true;
    return [{ kind: "reentry_approval", step, reason, provenance: "declared", origin: ORIGIN }];
  });
  return wrote;
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const { REENTRY_APPROVED_RE_DQ, REENTRY_APPROVED_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
  const m = cmd.match(REENTRY_APPROVED_RE_DQ);
  if (!m) {
    if (!REENTRY_APPROVED_LOOKSLIKE_RE.test(cmd)) return false;
    pushUnapplied('workflow-mark: malformed REENTRY_APPROVED — expected: echo "<<WORKFLOW_REENTRY_APPROVED_<step>: {reason}>>"');
    return true;
  }
  const [, step, reason] = m;
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — reentry approval of "${step}" NOT applied.`);
    return true;
  }
  try {
    if (recordReentryApproval(sessionId, step, reason)) {
      pushMessage(`[workflow] reentry approval recorded: ${step} may run one more round.`);
    } else {
      pushUnapplied(`workflow-mark: reentry approval of "${step}" NOT applied — ${step} is not held at the reentry limit.`);
    }
  } catch (e) {
    pushUnapplied(`workflow-mark: reentry approval of "${step}" failed — ${e.message}.`);
  }
  return true;
}

module.exports = { handle, recordReentryApproval };
