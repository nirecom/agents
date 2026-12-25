"use strict";
// hooks/workflow-gate/review-delta-checker.js — the commit gate on a complete step's review debt (#2929 Step 15).
// A step with a round record blocks the commit when its last round was an extra-delta round left with concerns
// and not accepted (extra-delta-unaccepted), when a Dropped record still holds unsent, unaccepted paths
// (dropped-pending), or when either record cannot be read. The accept sentinel of the step clears the first, and
// the second only once no rerun can send the paths; until then the message names the rerun alone.
// Reads only round-record.js (the round record and the Dropped record), never the review loop.

const {
  recordFormatsOf, rowsFor, windowFor, extraDeltaResidualOf, droppedDebtOf, unreadableRecordsOf,
} = require("../workflow-state/reentry/round-record");

const PASS = Object.freeze({ action: "pass" });
const PREFIX = "review-delta";

function exitHint(step) {
  const { acceptSentinelForm } = require("../workflow-state/reentry/accept-gate");
  return acceptSentinelForm(step === "review_tests" ? "review-tests-warnings" : "review-residual", step, { overLimit: false });
}

// checkReviewDelta(step, {state, sessionId}) -> {action: "pass"} | {action: "block", reason}.
function checkReviewDelta(step, ctx) {
  const c = ctx || {};
  const formats = recordFormatsOf(step);
  if (formats.length === 0 || !c.sessionId) return PASS;
  const block = (code, text) => ({ action: "block", reason: `${step}: ${PREFIX}: ${code} — ${text}` });
  const rows = rowsFor(c.sessionId, step);
  const tornRows = unreadableRecordsOf(c.sessionId, step);
  if (tornRows.length) {
    return block("record-unreadable", `the review round record (${tornRows.join(", ")}) cannot be read; re-run the step's review to rebuild it`);
  }
  const events = (c.state && c.state.events) || [];
  const dropped = droppedDebtOf(c.sessionId, step, { view: c.state, events, rows });
  if (dropped.unreadable.length) {
    return block("dropped-unreadable", `the Dropped record (${dropped.unreadable.join(", ")}) cannot be read; re-run the step's review to rebuild it`);
  }
  const win = windowFor(c.state, events, step);
  const xd = formats.filter((f) => extraDeltaResidualOf(rows[f] || [], win, events, step));
  if (xd.length) {
    return block("extra-delta-unaccepted", `the extra delta review after completion left concerns (${xd.join(", ")}); fix them and re-run the review, or accept: ${exitHint(step)}`);
  }
  if (dropped.pending.length) {
    const accept = dropped.acceptable.length ? `, or accept: ${exitHint(step)}` : "";
    return block("dropped-pending", `a review round could not send every changed path (${dropped.pending.join(", ")}); re-run the review${accept}`);
  }
  return PASS;
}

module.exports = { checkReviewDelta };
