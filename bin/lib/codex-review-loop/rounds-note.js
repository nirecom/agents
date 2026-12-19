"use strict";
// bin/lib/codex-review-loop/rounds-note.js — the one sentence that tells the author how many reviews a
// change gets (#3267 S16). Cap 2 is the sentence of #3267 comment 2 verbatim; another cap states its own
// total and last round. Read by vs_emit (bin/review-rounds-note) and the session facts (REVIEW_ROUNDS_NOTE).

// roundsNote(cap) -> the sentence for a positive integer cap.
function roundsNote(cap) {
  const n = Number(cap);
  if (!Number.isInteger(n) || n < 1) throw new Error(`roundsNote: cap must be a positive integer, got ${cap}`);
  if (n === 1) return "Reviews: 1 in total. Round 1 reads the whole change; none follows. Report whatever stays unfixed.";
  const later = n === 2 ? "round 2 reads only your fixes" : `rounds 2 to ${n} read only your fixes`;
  return `Reviews: ${n} in total. Round 1 reads the whole change; ${later}; normally none follows. ` +
    "Before round 2, sweep the whole change for every defect of the same kind. Report whatever stays unfixed.";
}

module.exports = { roundsNote };
