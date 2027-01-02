"use strict";
// validate-review-verdict/candidates.js — the allowlists an answer's numbers are checked against.

// numberSets(artifact) → { candidates (every listed issue), parents (sub-of may attach to),
// byNumber (candidate lookup) }. A verdict naming anything outside the sets is a hallucination.
// `parents` holds only the parent_is_meta parent of a `resolved` candidate (issue-verdict-cascade
// IC-C2): an unresolved candidate's parent is an unknown, and an unknown never widens an allowlist.
function numberSets(artifact) {
  const candidates = new Set();
  const parents = new Set();
  const byNumber = new Map();
  const list = Array.isArray(artifact.candidates) ? artifact.candidates : [];
  for (const c of list) {
    if (!c || !Number.isInteger(c.number)) continue;
    candidates.add(c.number);
    byNumber.set(c.number, c);
    if (c.relation_status === "resolved" && c.parent_is_meta === true &&
        Number.isInteger(c.parent_number)) {
      parents.add(c.parent_number);
    }
  }
  return { candidates, parents, byNumber };
}

module.exports = { numberSets };
