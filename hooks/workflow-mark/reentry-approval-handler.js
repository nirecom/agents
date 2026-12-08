"use strict";
// Handles <<WORKFLOW_REENTRY_APPROVED_<step>: answer=<seq>>> (#3143, #3249): the user approved one more
// round of a step held at the reentry limit in the accept dialog, so acceptGate passes the named
// over-limit answer and a reentry_approval {reason: display, answer_seq} is appended with the answer's
// accept_answer_used. Nothing is written for a step that is not held or an answer the gate refuses.

const ORIGIN = "reentry-approval-sentinel";
const ACCEPT_KIND = "reentry-approval";

// recordReentryApproval(sid, step, answerSeq) -> null when appended, else why it was not.
function recordReentryApproval(sessionId, step, answerSeq) {
  const { appendEvents } = require("../workflow-state/state-io/events");
  const { isReentryHeld, acceptGate, usedEventOf } = require("../workflow-state/reentry");
  let why = "state was not examined";
  appendEvents(sessionId, (events) => {
    if (!isReentryHeld(events, step)) {
      why = `${step} is not held at the reentry limit`;
      return [];
    }
    const gate = acceptGate(events, { step, accept: ACCEPT_KIND, answerSeq });
    if (gate.error) {
      why = gate.error;
      return [];
    }
    why = null;
    return [
      { kind: "reentry_approval", step, reason: gate.display, answer_seq: answerSeq, provenance: "declared", origin: ORIGIN },
      usedEventOf(gate, ORIGIN),
    ];
  });
  return why;
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const { REENTRY_APPROVED_RE_DQ, REENTRY_APPROVED_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
  const { parseAnswerRef, answerRefHint } = require("../workflow-state/reentry");
  const m = cmd.match(REENTRY_APPROVED_RE_DQ);
  if (!m) {
    if (!REENTRY_APPROVED_LOOKSLIKE_RE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed REENTRY_APPROVED — expected: echo "<<WORKFLOW_REENTRY_APPROVED_<step>: answer=<seq>>>". ${answerRefHint("<step>", ACCEPT_KIND)}.`);
    return true;
  }
  const [, step, field] = m;
  const answerSeq = parseAnswerRef(field);
  if (answerSeq === null) {
    pushUnapplied(`workflow-mark: reentry approval of "${step}" NOT applied — the field must be exactly answer=<seq> of a human accept answer. ${answerRefHint(step, ACCEPT_KIND)}.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — reentry approval of "${step}" NOT applied.`);
    return true;
  }
  try {
    const why = recordReentryApproval(sessionId, step, answerSeq);
    if (why === null) pushMessage(`[workflow] reentry approval recorded: ${step} may run one more round.`);
    else pushUnapplied(`workflow-mark: reentry approval of "${step}" NOT applied — ${why}.`);
  } catch (e) {
    pushUnapplied(`workflow-mark: reentry approval of "${step}" failed — ${e.message}.`);
  }
  return true;
}

module.exports = { handle, recordReentryApproval };
