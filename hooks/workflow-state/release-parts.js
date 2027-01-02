"use strict";
// hooks/workflow-state/release-parts.js — where a session stands in its release parts (#2581).
// Every "is there a release part left" question is answered here; without a declaration each answer is today's.

const { foldReleaseParts } = require("./state-io/release-parts-fold");

// releasePartsOf(state) -> the fold, or null when no release part is declared.
function releasePartsOf(state) {
  if (!state) return null;
  return state.release_parts || foldReleaseParts(state.events);
}

const currentPart = (state) => (releasePartsOf(state) || { current: 1 }).current;
const totalParts = (state) => (releasePartsOf(state) || { total: 0 }).total;
const hasLaterParts = (state) => currentPart(state) < totalParts(state);

// The raw status is enough: merge_to_main is never resolved as complete from older evidence here.
const isMerged = (state) => (((state && state.steps) || {}).merge_to_main || {}).status === "complete";

function hasUnreleasedParts(state) {
  const current = currentPart(state);
  const total = totalParts(state);
  return current <= total && !(current === total && isMerged(state));
}

function issueLinkMode(state) {
  const { ended } = releasePartsOf(state) || {};
  return hasLaterParts(state) || (ended && ended.close === false) ? "refs" : "closes";
}

// The way out that every refusal for an unreleased part names.
const unreleasedMessage = (state) => `release part ${currentPart(state)}/${totalParts(state)} is not the last one yet. `
  + "To release the rest, run bin/workflow/next-step and follow it; "
  + "to stop splitting, run bin/workflow/release-part end --close|--keep-open --session <sid>";

module.exports = { releasePartsOf, currentPart, totalParts, hasLaterParts, hasUnreleasedParts, issueLinkMode, unreleasedMessage };
