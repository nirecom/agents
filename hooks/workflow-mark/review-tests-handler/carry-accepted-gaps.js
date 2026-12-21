"use strict";
// #3313 D1: an applied WARNINGS_ACCEPTED carries the rows of the gate's last HIGH snapshot whose content
// OID is unchanged into the session's accepted-gaps ledger, then removes the snapshot. An unreviewed accept
// carries nothing; a refused one (UNCHANGED_OUTCOMES) keeps the snapshot for a retry.
// Entrypoint-private to review-tests-handler.js.

const { CLEAR_OUTCOME } = require("../../workflow-state/state-io/review-tests");
const store = require("../../workflow-state/state-io/review-tests-accepted-gaps");

const CARRY_OUTCOMES = [CLEAR_OUTCOME.WARNINGS_CLEARED, CLEAR_OUTCOME.RECOVERED, CLEAR_OUTCOME.RECOVERED_TERMINAL,
  CLEAR_OUTCOME.RECOVERED_CONTINUING, CLEAR_OUTCOME.RECOVERED_FALLBACK];
const DROP_OUTCOMES = CARRY_OUTCOMES.concat([CLEAR_OUTCOME.RECOVERED_UNREVIEWED]);

// carryAcceptedGaps(sessionId, outcome, acceptReason, pushMessage) — never throws; a failure keeps the accept.
function carryAcceptedGaps(sessionId, outcome, acceptReason, pushMessage) {
  if (!DROP_OUTCOMES.includes(outcome)) return;
  try {
    const r = CARRY_OUTCOMES.includes(outcome) ? store.carrySnapshot(sessionId, acceptReason) : null;
    store.removeSnapshot(sessionId);
    if (r) {
      pushMessage(`[workflow] review_tests: carried ${r.carried} accepted gate HIGH row(s) to the session ledger; ` +
        `skipped ${r.skipped} (file changed or unverifiable — asked again next review).`);
    }
  } catch (e) {
    pushMessage(`[workflow] review_tests accepted-gap carry warning: ${e.message} — the accept is recorded; ` +
      "the gate HIGH rows will be asked again.");
  }
}

module.exports = { CARRY_OUTCOMES, carryAcceptedGaps };
