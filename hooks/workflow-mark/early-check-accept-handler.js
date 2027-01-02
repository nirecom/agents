"use strict";
// WORKFLOW_EARLY_CHECK_ACCEPTED: step=<step> key=<8 hex> <reason> (#3085).
// Records the user's approval of the violations the early pre-commit check showed last, for one
// passage of that boundary. Anything that does not match what was shown is UNAPPLIED.

const { EARLY_CHECK_ACCEPTED_RE_DQ, EARLY_CHECK_ACCEPTED_LOOKSLIKE } = require("../lib/sentinel-patterns");
const { readState } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { accept } = require("../lib/early-precommit/record");
const { validateSkipReason } = require("./skip-reason");

const LABEL = "EARLY_CHECK_ACCEPTED";
const FORM = "echo \"<<WORKFLOW_EARLY_CHECK_ACCEPTED: step=<write_tests|write_code|docs> key=<8 hex> <reason>>>\"";

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const unapplied = (why) => {
    pushUnapplied(`workflow-mark: ${LABEL} UNAPPLIED, no approval recorded — ${why}`);
    return true;
  };
  const m = cmd.match(EARLY_CHECK_ACCEPTED_RE_DQ);
  if (!m) {
    if (!EARLY_CHECK_ACCEPTED_LOOKSLIKE.test(cmd)) return false;
    return unapplied(`malformed; expected: ${FORM}; <reason> must not contain ( ) ; | & $ > or a backtick.`);
  }
  const [, step, key, reason] = m;
  const r = validateSkipReason(sanitizeLine(reason));
  if (!r.ok) return unapplied(`malformed; ${r.msg}`);
  const state = sessionId ? readState(sessionId) : null;
  if (!state) return unapplied("no workflow state for this session.");
  try {
    if (!accept(sessionId, { step, key, events: state.events })) {
      return unapplied(`step ${step} and key ${key} are not what the early check showed last.`);
    }
  } catch (e) {
    return unapplied(`failed to write the record: ${e.message}`);
  }
  pushMessage(`[workflow] ${LABEL}: recorded for one passage of the ${step} boundary; repeat the stopped call now.`);
  return true;
}

module.exports = { handle };
