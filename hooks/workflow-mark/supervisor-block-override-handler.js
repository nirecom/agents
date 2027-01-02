"use strict";
// #2709 / #2597 — WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED.
//
//   echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: <run-id|stage> <reason>>>"  (stage form: #3170 S3, at the cap)
// Records the user's reviewed acceptance of a BLOCK / WARN audit verdict (TR5 or a TR1-3 plan
// stage, which also takes CONTINUE), or of an unsettled TR1-3 run (#2853). settings.json `ask` puts
// every emission through the permission dialog; this handler is the only sentinel write path; a
// TR1-3 run past the audit run cap is also accepted by the CONFIRM Allow (confirm-cap-acceptance.js). The retired
// WORKFLOW_SUPERVISOR_BLOCK_ACCEPTED name records nothing: its ask row is gone, so honouring it
// would let an un-dialogued emission write.

const {
  SUPERVISOR_VERDICT_ACCEPTED_RE_DQ,
  SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE,
  SUPERVISOR_BLOCK_ACCEPTED_RETIRED_LOOKSLIKE_RE,
  PLAN_AUDIT_STAGE_NAMES,
} = require("../lib/sentinel-patterns");
const { recordReviewedVerdictAcceptance, MIN_REASON_LEN } = require("../lib/supervisor-block-override");
const { sanitizeLine } = require("../lib/output-sanitize");

const LABEL = "WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED";
const RETIRED_LABEL = "WORKFLOW_SUPERVISOR_BLOCK_ACCEPTED";
const REPORTER = "workflow-mark:supervisor-block-override";
const STAGES = PLAN_AUDIT_STAGE_NAMES.join("|");
const FORM = `echo "<<${LABEL}: <run-id|${STAGES}> <reason>>>"`;

function handle(ctx) {
  const { cmd, sessionId, pushMessage, signalFatal } = ctx;
  const m = cmd.match(SUPERVISOR_VERDICT_ACCEPTED_RE_DQ);
  if (m) {
    if (!sessionId) {
      signalFatal(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
      return true;
    }
    const target = m[1];
    const stage = PLAN_AUDIT_STAGE_NAMES.includes(target) ? target : undefined;
    const reason = sanitizeLine(m[2].trim());
    let r;
    try {
      r = recordReviewedVerdictAcceptance(sessionId,
        stage ? { stage, reason, reporter: REPORTER } : { runId: target, reason, reporter: REPORTER });
    } catch (e) {
      pushMessage(`workflow-mark: ${LABEL} failed — ${e.message}; acceptance NOT recorded.`);
      return true;
    }
    if (!r || r.ok !== true) {
      pushMessage(`workflow-mark: ${LABEL} refused — ${(r && r.message) || "unknown error"} Acceptance NOT recorded.`);
      return true;
    }
    const trs = Array.isArray(r.tr_ids) && r.tr_ids.length > 0 ? r.tr_ids.join(", ") : "no trigger";
    const what = stage ? `the audit outcome of the ${stage} stage` : `the audit verdict of ${target}`;
    pushMessage(`workflow-mark: ${LABEL} recorded — ${what} (${trs}) accepted ` +
      "while the plan artifacts (and, for TR5, the code) stay unchanged." + (r.note ? ` ${r.note}` : ""));
    return true;
  }
  if (SUPERVISOR_VERDICT_ACCEPTED_LOOKSLIKE_RE.test(cmd)) {
    pushMessage(
      `workflow-mark: malformed ${LABEL} — expected: ${FORM} ` +
        `(<run-id> is run-NNNN, or name a plan stage (${STAGES}) at its audit run cap; <reason> is at least ${MIN_REASON_LEN} characters without >). Acceptance NOT recorded.`
    );
    return true;
  }
  if (SUPERVISOR_BLOCK_ACCEPTED_RETIRED_LOOKSLIKE_RE.test(cmd)) {
    pushMessage(
      `workflow-mark: ${RETIRED_LABEL} was renamed to ${LABEL} and records nothing. ` +
        `Re-issue it as ${FORM} (<reason> is at least ${MIN_REASON_LEN} characters). Acceptance NOT recorded.`
    );
    return true;
  }
  return false;
}

module.exports = { handle };
