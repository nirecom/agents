"use strict";
// Issue #3229 S9 — WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>. Records the user's waiver of the post-fix
// reproduction run on the step and key hooks/lib/run-tests-completion-note.js reads, so the PR body
// discloses it; the message points at `reproduction-evidence disclose` for an already-open PR.
// An empty or malformed form, or a missing session, is UNAPPLIED and writes nothing.

const { REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ, REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE } = require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { validateSkipReason } = require("./skip-reason");
const { REPRODUCTION_WAIVER_STEP, REPRODUCTION_WAIVER_KEY } = require("../lib/run-tests-completion-note");

const LABEL = "REPRODUCTION_UNVERIFIED_ACCEPTED";
const ORIGIN = "workflow-mark-reproduction-waive";
const FORM = "echo \"<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>>>\"";

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ);
  if (!m) {
    if (!REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed WORKFLOW_${LABEL} — expected: ${FORM}; ` +
      "<reason> must not contain ( ) ; | & $ > or a backtick. Nothing recorded.");
    return true;
  }
  const r = validateSkipReason(sanitizeLine(m[1]));
  if (!r.ok) {
    pushUnapplied(`workflow-mark: malformed WORKFLOW_${LABEL} — ${r.msg} Nothing recorded.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
    return true;
  }
  try {
    appendEvents(sessionId, () => [{
      kind: "step_annotation", step: REPRODUCTION_WAIVER_STEP, key: REPRODUCTION_WAIVER_KEY,
      value: { reason: r.reason, at: new Date().toISOString() }, provenance: "declared", origin: ORIGIN,
    }]);
    pushMessage(`[workflow] ${LABEL}: waiver recorded. If a PR is already open, run ` +
      "`bin/workflow/reproduction-evidence disclose --session <sid>` to add the `Unverified reproduction:` line to its body.");
  } catch (e) {
    pushUnapplied(`workflow-mark: failed to write state — ${e.message}. ${LABEL} NOT recorded.`);
  }
  return true;
}

module.exports = { handle };
