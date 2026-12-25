"use strict";
// hooks/workflow-state/state-io/loop-accept.js — the review-residual accept (#3267 S5): the user accepted
// the concerns a step's last review left (WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_<step>). One appendEvents
// batch records review_residual_accept {step, formats, reason}; review_security also completes there
// (completion_basis=review-residual-accepted), while outline / detail stay pending for their CONFIRM gate.
// After the batch, a plan step's review cycle is closed on disk: round-number.txt is removed and an exit 6
// terminal gains its exit6 marker, so hasUnresolvedReviewCycle and the wrapper's exit 9 guard release.
// Whether the accept applies is exit-applicability.js judge()'s verdict: the caller's gates the call, and a
// re-judgment on the rows read inside the builder decides the recorded formats.
// A complete step takes the accept only for its #2929 review debt (extra-delta residual, pending Dropped): the
// status stays. The Dropped records of the step that no rerun can send are marked accepted; the others stay.

const fs = require("fs");
const events = require("./events");
const CD = require("./control-dir");
const { writeExit6Marker, terminalOf } = require("./exit6-marker");

const DROPPED = require("path").join(__dirname, "..", "..", "..", "bin", "lib", "review-baseline", "records.js");
const ORIGIN = "review-residual-accept";
const COMPLETING_STEPS = Object.freeze(["review_security"]);

// closeReviewCycle(sid, step, formats, reason) — the plan step's on-disk cycle marks for each accepted format.
function closeReviewCycle(sid, step, formats, reason) {
  const { recordFormatsOf } = require("../reentry/round-record");
  for (const format of formats.filter((f) => recordFormatsOf(step).includes(f))) {
    fs.rmSync(CD.controlPath(sid, `${format}-round-number.txt`, { forWrite: true }), { force: true });
    const t = terminalOf(sid, format);
    if (t && t.rc === "6") writeExit6Marker(sid, format, reason);
  }
}

// buildBatch(step, formats, reason, complete) -> the accept batch; the accept event is last, so the over-limit
// stamp (the new reentry anchor) lands on it. A step already complete keeps its status.
function buildBatch(step, formats, reason, complete) {
  const out = [];
  if (COMPLETING_STEPS.includes(step) && !complete) {
    out.push({ kind: "step_status", step, status: "complete", provenance: "declared", origin: ORIGIN });
    out.push({ kind: "step_annotation", step, key: "completion_basis", value: "review-residual-accepted",
      provenance: "declared", origin: ORIGIN });
  }
  out.push({ kind: "review_residual_accept", step, formats: formats.slice(), reason, provenance: "declared", origin: ORIGIN });
  return out;
}

// applyResidualAccept(sid, step, reason, verdict, opts) -> null when applied, else why it was not.
// opts.acceptReason (the sentinel path) runs acceptGate inside the lock; its explanation becomes the reason.
function applyResidualAccept(sid, step, reason, verdict, opts = {}) {
  if (!verdict || verdict.applicable !== true || !Array.isArray(verdict.formats) || verdict.formats.length === 0) {
    return `the ${step} review left no residual to accept`;
  }
  const gated = Object.prototype.hasOwnProperty.call(opts, "acceptReason");
  let why = "state was not examined";
  let recorded = reason;
  let formats = [];
  let unsendable = [];
  let complete = false;
  events.appendEvents(sid, (evs, view) => {
    const status = (((view && view.steps) || {})[step] || {}).status;
    // The caller's verdict was judged before the lock; the rows read here decide what is recorded.
    const fresh = status === "skipped" ? null : rejudge(sid, step, view, evs);
    complete = status === "complete";
    if (!fresh || (complete && !fresh.applicable)) {
      why = `${step} is already ${status}`;
      return [];
    }
    if (!fresh.applicable) {
      why = require("../reentry/exit-applicability").reasonText(fresh.reason);
      return [];
    }
    formats = fresh.formats;
    let gate = null;
    if (gated) {
      const { acceptGate } = require("../reentry/accept-gate");
      gate = acceptGate(evs, { step, kind: "review-residual", reason: opts.acceptReason });
      if (gate.error) {
        why = gate.error;
        return [];
      }
      recorded = gate.display;
    }
    why = null;
    unsendable = unsendableOf(sid, step, view, evs);
    const batch = buildBatch(step, formats, recorded, complete);
    return gate ? require("../reentry/accept-gate").stampOverLimit(batch, gate) : batch;
  });
  if (why !== null) return why;
  if (!COMPLETING_STEPS.includes(step)) closeReviewCycle(sid, step, formats, recorded);
  for (const format of unsendable) require(DROPPED).acceptDropped(sid, format, recorded);
  return null;
}

// unsendableOf(sid, step, view, evs) -> the formats whose Dropped paths no rerun can send (#2929). Judged before
// the batch, which may open a new reentry; a Dropped a rerun can still send is never accepted here.
function unsendableOf(sid, step, view, evs) {
  const { droppedDebtOf, rowsFor } = require("../reentry/round-record");
  return droppedDebtOf(sid, step, { view, events: evs || [], rows: rowsFor(sid, step) }).acceptable;
}

// rejudge(sid, step, view, evs) -> judge()'s review-residual verdict on the round record read now.
function rejudge(sid, step, view, evs) {
  const { judge } = require("../reentry/exit-applicability");
  const { rowsFor } = require("../reentry/round-record");
  return judge({ step, kind: "review-residual", view, events: evs || [], rows: rowsFor(sid, step), sid });
}

module.exports = { applyResidualAccept };
