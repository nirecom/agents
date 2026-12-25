"use strict";
// hooks/workflow-state/state-io/review-tests-delta.js — review_tests stays complete across a review delta (#2929 Step 13/14).
// A write_code completion that leaves the review scope stale or missing records review_delta_due instead of a reopen;
// the next passing /review-tests confirms its manifest with annotations only, and WARNINGS_ACCEPTED settles the
// review debt of a complete review_tests (extra-delta residual, pending Dropped) without a step_status event.
// Entrypoint-private to state-io/review-tests.js.

const path = require("path");
const events = require("./events");

const DELTA_DUE_KEY = "review_delta_due";
const DELTA_DUE_REASONS = Object.freeze(["write-code-stale", "write-code-missing"]);
const DEBT_REASONS = Object.freeze(["extra-delta-residual", "dropped-pending"]);
const DELTA_ACCEPTED = "delta-accepted";
const DROPPED = path.join(__dirname, "..", "..", "..", "bin", "lib", "review-baseline", "records.js");

const reviewTestsOf = (view) => ((view && view.steps && view.steps.review_tests) || {});

// deltaDueEvents(reason, origin) -> the annotation that marks the change since the passing review as due.
function deltaDueEvents(reason, origin) {
  return [{ kind: "step_annotation", step: "review_tests", key: DELTA_DUE_KEY, value: { reason },
    provenance: "observed", origin }];
}

// confirmDeltaReview(sid, fields) -> true when review_tests was complete with a review delta due: the fields
// of the passing review land as annotations, with no step_status event. False leaves the caller's markStep.
function confirmDeltaReview(sessionId, fields) {
  let done = false;
  events.appendEvents(sessionId, (_evs, current) => {
    const rt = reviewTestsOf(current);
    done = rt.status === "complete" && Boolean(rt[DELTA_DUE_KEY]);
    if (!done) return [];
    return Object.entries(Object.assign({}, fields, { [DELTA_DUE_KEY]: null })).map(([key, value]) => (
      { kind: "step_annotation", step: "review_tests", key, value, provenance: "observed", origin: "review-tests-delta" }));
  });
  return done;
}

// deltaAccept(sid, current, c) -> {outcome, events} when a complete review_tests carries review debt, else null.
// c: {reason, files, ann, events} of clearBranch. Without a manifest nothing is written, so review_delta_due stays.
function deltaAccept(sessionId, current, c) {
  const rt = reviewTestsOf(current);
  if (rt.status !== "complete" || rt.warnings_summary) return null;
  const { judge } = require("../reentry/exit-applicability");
  const { rowsFor } = require("../reentry/round-record");
  const v = judge({ step: "review_tests", kind: "review-tests-warnings", view: current, events: c.events || [],
    rows: rowsFor(sessionId, "review_tests"), sid: sessionId });
  if (!v.applicable || !DEBT_REASONS.includes(v.reason)) return null;
  const { buildReviewScopeAnnotation, CLEAR_OUTCOME } = require("./review-tests");
  if (!c.files) return { outcome: CLEAR_OUTCOME.MANIFEST_UNAVAILABLE, events: [] };
  const origin = "accept-delta-review-tests";
  const out = [c.ann("warnings_accepted_reason", c.reason || null, "declared", origin)];
  for (const [key, value] of Object.entries(buildReviewScopeAnnotation(c.files))) out.push(c.ann(key, value, "observed", origin));
  out.push(c.ann(DELTA_DUE_KEY, null, "observed", origin));
  out.push({ kind: "review_residual_accept", step: "review_tests", formats: ["test-review"], reason: c.reason || "",
    provenance: "declared", origin });
  return { outcome: DELTA_ACCEPTED, events: out };
}

// acceptableDropped(sid, view, events) -> the record formats whose Dropped paths no rerun can send any more.
function acceptableDropped(sessionId, view, evs) {
  const { droppedDebtOf, rowsFor } = require("../reentry/round-record");
  return droppedDebtOf(sessionId, "review_tests", { view, events: evs || [], rows: rowsFor(sessionId, "review_tests") }).acceptable;
}

// acceptDropped(sid, reason, formats?) — after a DELTA_ACCEPTED batch: the paths no rerun can send are accepted
// too, the others stay to be sent. formats is acceptableDropped judged before the batch, which may open a new
// reentry; without it the current state is judged.
function acceptDropped(sessionId, reason, formats) {
  const view = formats ? null : require("./core").readState(sessionId);
  for (const format of formats || acceptableDropped(sessionId, view, view && view.events)) {
    require(DROPPED).acceptDropped(sessionId, format, reason || "");
  }
}

module.exports = {
  DELTA_DUE_KEY, DELTA_DUE_REASONS, DELTA_ACCEPTED, deltaDueEvents, confirmDeltaReview, deltaAccept, acceptableDropped, acceptDropped,
};
