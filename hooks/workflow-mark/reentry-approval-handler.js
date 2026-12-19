"use strict";
// Handles <<WORKFLOW_REENTRY_APPROVED_<step>: step=<step> kind=reentry-approval over-limit <reason>>> (#3143,
// #3262): the user approved one more round of a step held at the reentry limit in the ask dialog of the
// echo itself, so acceptGate passes the reason and one reentry_approval {reason: explanation} carrying the
// over-limit mark is appended. Nothing is written for a step that is not held or a reason the gate refuses.

const ORIGIN = "reentry-approval-sentinel";
const ACCEPT_KIND = "reentry-approval";

// recordReentryApproval(sid, step, reason) -> null when appended, else why it was not.
function recordReentryApproval(sessionId, step, reason) {
  const { appendEvents } = require("../workflow-state/state-io/events");
  const { acceptGate, stampOverLimit, parseAcceptReason } = require("../workflow-state/reentry");
  const { judge, reasonText } = require("../workflow-state/reentry/exit-applicability");
  let why = "state was not examined";
  appendEvents(sessionId, (events, current) => {
    // #3267 S2b backstop: the judgment the guard ran before the dialog.
    const parsed = parseAcceptReason(reason) || {};
    const v = judge({ step, kind: ACCEPT_KIND, view: current, events, sid: sessionId, overLimit: parsed.overLimit === true });
    if (!v.applicable) {
      why = v.reason === "not-held" ? `${step} is not held at the reentry limit` : reasonText(v.reason);
      return [];
    }
    const gate = acceptGate(events, { step, kind: ACCEPT_KIND, reason });
    if (gate.error) {
      why = gate.error;
      return [];
    }
    why = null;
    return stampOverLimit([{ kind: "reentry_approval", step, reason: gate.display, provenance: "declared", origin: ORIGIN }], gate);
  });
  return why;
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const { REENTRY_APPROVED_RE_DQ, REENTRY_APPROVED_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
  const { parseAcceptReason, acceptSentinelHint } = require("../workflow-state/reentry");
  const m = cmd.match(REENTRY_APPROVED_RE_DQ);
  if (!m) {
    if (!REENTRY_APPROVED_LOOKSLIKE_RE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed REENTRY_APPROVED — ${acceptSentinelHint(ACCEPT_KIND, "<step>", { overLimit: true })}.`);
    return true;
  }
  const [, step, field] = m;
  if (parseAcceptReason(field) === null) {
    pushUnapplied(`workflow-mark: reentry approval of "${step}" NOT applied — the reason must be ` +
      `\`step=${step} kind=${ACCEPT_KIND} over-limit <reason>\`; ${acceptSentinelHint(ACCEPT_KIND, step, { overLimit: true })}.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — reentry approval of "${step}" NOT applied.`);
    return true;
  }
  try {
    const why = recordReentryApproval(sessionId, step, field);
    if (why === null) pushMessage(`[workflow] reentry approval recorded: ${step} may run one more round.`);
    else pushUnapplied(`workflow-mark: reentry approval of "${step}" NOT applied — ${why}.`);
  } catch (e) {
    pushUnapplied(`workflow-mark: reentry approval of "${step}" failed — ${e.message}.`);
  }
  return true;
}

module.exports = { handle, recordReentryApproval };
