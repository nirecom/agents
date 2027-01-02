"use strict";
// hooks/lib/finding-approval/unreviewed.js — did the user approve filing exactly this final artifact
// without a review (#3342)? Only the approving option of `filing-approval-dialog --unreviewed` leaves the
// artifact's sha256 on a record. Validity rules: docs/architecture/claude-code/filing-approval.md.

const { alive } = require("./keys");
const { readPromptId, readRows, currentRows, recordsIn, shownKeysOf } = require("./store");

// hasUnreviewedApproval(sid, sha, nowMs) -> boolean. Records that cannot be read count as no approval.
function hasUnreviewedApproval(sid, sha, nowMs = Date.now()) {
  const promptId = sid ? readPromptId(sid) : null;
  if (!promptId) return false;
  const shownLater = new Set();
  for (const row of currentRows(readRows(sid), promptId).reverse()) {
    const hit = recordsIn(row).find((r) => r && r.unreviewed_sha256 === sha && alive(r.at, nowMs));
    if (hit) return !(hit.keys || []).flat().some((k) => shownLater.has(k));
    for (const key of shownKeysOf(row)) shownLater.add(key);
  }
  return false;
}

module.exports = { hasUnreviewedApproval };
