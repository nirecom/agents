"use strict";
// hooks/workflow-state/release-parts/boundary.js — closes a released part and opens the next one (#2581).
// The event batch comes last and the condition holds until it is written, so an interrupted run converges on the next call.

const { releasePartsOf, hasLaterParts } = require("../release-parts");
const { RELEASE_PART_REASON } = require("../state-io/release-parts-fold");

// delivery_profile stays: the next part is delivered the same way.
const CLEARED_FIELDS = ["session_worktree", "last_pushed_sha", "merge_base_baseline"];

// The steps one release part repeats.
function partSteps() {
  const { VALID_STEPS } = require("../state-io");
  return VALID_STEPS.slice(VALID_STEPS.indexOf("branching_complete"), VALID_STEPS.indexOf("cleanup") + 1);
}

// whyNot(state) -> null when the boundary is due, else {reason, message, command?}.
function whyNot(state) {
  const isComplete = (step) => ((state.steps || {})[step] || {}).status === "complete";
  if (!hasLaterParts(state) || !isComplete("merge_to_main") || !isComplete("cleanup")) {
    return { reason: "not-applicable", message: "no released part waits for its boundary" };
  }
  const { current, delivered } = releasePartsOf(state);
  if (delivered.some((d) => d.part === current)) return null;
  return {
    reason: "no-delivery-record",
    message: `release part ${current} is merged but its PR is not recorded; find the PR with bin/github-issues/find-pr-by-marker.sh --all, then record it`,
    command: `node "$AGENTS_MAIN_ROOT"/bin/workflow/release-part deliver --session ${state.session_id} --pr <N>`,
  };
}

// closeReleasePart(sid) -> {closed: true, next} | {closed: false, reason, message, command?}.
function closeReleasePart(sid) {
  const io = require("../state-io");
  const cycle = require("../cycle-state");
  const state = io.readState(sid);
  const refusal = state ? whyNot(state) : { reason: "not-applicable", message: "the session has no state" };
  if (refusal) return { closed: false, ...refusal };
  let doing = "archiving the control files";
  try {
    cycle.archiveControlFiles(sid, cycle.nextCycleNumber(state.events));
    for (const field of CLEARED_FIELDS) {
      doing = `clearing ${field}`;
      cycle.STATE_FIELD_CLEARERS[field](sid);
    }
  } catch (e) {
    return { closed: false, reason: "clear-failed", message: `${doing} failed: ${e && e.message}; run next-step again` };
  }
  io.appendEvents(sid, (events, current) => (whyNot(current) ? []
    : [cycle.boundaryEvent(events, RELEASE_PART_REASON), ...partSteps().flatMap(cycle.stepResetEvents)]));
  return { closed: true, next: releasePartsOf(io.readState(sid)).current };
}

module.exports = { closeReleasePart, whyNot, partSteps };
