"use strict";
// Handles <<WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_<step>: step=<step> kind=review-residual[ over-limit] <reason>>>
// (#3267 S5): the user accepted, in the ask dialog of the echo itself, the concerns the last review of
// outline / detail / review_security left. exit-applicability.js judge() decides whether the step has a
// residual (the backstop behind the PreToolUse guard); loop-accept.js writes the accept. A step without a
// residual, or a reason acceptGate refuses, writes nothing and is reported on the strong channel.

const ACCEPT_KIND = "review-residual";

// judgeResidual(sid, step, overLimit) -> judge()'s verdict for the step's current state and round record.
function judgeResidual(sessionId, step, overLimit) {
  const { readState } = require("../workflow-state/state-io");
  const { judge, rowsFor } = require("../workflow-state/reentry");
  const view = readState(sessionId);
  if (!view) return { applicable: false, reason: "no workflow state for this session", formats: [] };
  return judge({ step, kind: ACCEPT_KIND, view, events: view.events || [], rows: rowsFor(sessionId, step), overLimit, sid: sessionId });
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const { REVIEW_RESIDUAL_ACCEPTED_RE_DQ, REVIEW_RESIDUAL_ACCEPTED_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
  const { parseAcceptReason, acceptSentinelHint, reasonText } = require("../workflow-state/reentry");
  const m = cmd.match(REVIEW_RESIDUAL_ACCEPTED_RE_DQ);
  if (!m) {
    if (!REVIEW_RESIDUAL_ACCEPTED_LOOKSLIKE_RE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed REVIEW_RESIDUAL_ACCEPTED — ${acceptSentinelHint(ACCEPT_KIND, "<step>")}.`);
    return true;
  }
  const [, step, field] = m;
  const parsed = parseAcceptReason(field);
  if (parsed === null) {
    pushUnapplied(`workflow-mark: review residual accept of "${step}" NOT applied — the reason must be ` +
      `\`step=${step} kind=${ACCEPT_KIND} <reason>\`; ${acceptSentinelHint(ACCEPT_KIND, step)}.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — review residual accept of "${step}" NOT applied.`);
    return true;
  }
  try {
    const verdict = judgeResidual(sessionId, step, parsed.overLimit);
    if (!verdict.applicable) {
      pushUnapplied(`workflow-mark: review residual accept of "${step}" NOT applied — ${reasonText(verdict.reason)}.`);
      return true;
    }
    const { applyResidualAccept } = require("../workflow-state/state-io/loop-accept");
    const why = applyResidualAccept(sessionId, step, parsed.text, verdict, { acceptReason: field });
    if (why === null) {
      pushMessage(`[workflow] review residual accepted: ${step} (${verdict.formats.join(", ")}); the remaining concerns stay recorded.`);
    } else {
      pushUnapplied(`workflow-mark: review residual accept of "${step}" NOT applied — ${why}.`);
    }
  } catch (e) {
    pushUnapplied(`workflow-mark: review residual accept of "${step}" failed — ${e.message}.`);
  }
  return true;
}

module.exports = { handle, judgeResidual };
