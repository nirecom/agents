"use strict";
// #2929 — WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=<none|step> key=<8 hex> reason=<reason>.
// The user's own verdict on a changed plan; the only writer of a verdict with by=user.

const { PLAN_IMPACT_USER_VERDICT_RE_DQ, PLAN_IMPACT_USER_VERDICT_LOOKSLIKE } = require("../lib/sentinel-patterns");
const { recordVerdict } = require("../workflow-state/plan-impact/record");
const { sanitizeLine } = require("../lib/output-sanitize");
const { validateSkipReason } = require("./skip-reason");

const LABEL = "PLAN_IMPACT_USER_VERDICT";
const FORM = `echo "<<WORKFLOW_${LABEL}: result=<none|outline|detail|write_tests|write_code> key=<8 hex> reason=<reason>>>"`;

function handle({ cmd, sessionId, pushMessage, pushUnapplied }) {
  const refuse = (why) => {
    pushUnapplied(`workflow-mark: ${LABEL} NOT recorded — ${why}`);
    return true;
  };
  const m = cmd.match(PLAN_IMPACT_USER_VERDICT_RE_DQ);
  if (!m) {
    if (!PLAN_IMPACT_USER_VERDICT_LOOKSLIKE.test(cmd)) return false;
    return refuse(`malformed; expected: ${FORM}; <reason> must not contain ( ) ; | & $ > or a backtick.`);
  }
  const reason = validateSkipReason(sanitizeLine(m[3]));
  if (!reason.ok) return refuse(reason.msg);
  if (!sessionId) return refuse("could not resolve session_id.");
  const step = m[1] === "none" ? null : m[1];
  const done = recordVerdict(sessionId, {
    key: m[2], by: "user", result: step ? "return" : "none", return_step: step, reason: reason.reason,
    fixes: step ? [{ step, path: "-", what: reason.reason }] : [],
  });
  if (!done.ok) return refuse(`${done.message}.`);
  pushMessage(`[workflow] ${LABEL}: ${step ? `return to ${step}` : "no fix needed"} recorded; run next-step now.`);
  return true;
}

module.exports = { handle };
