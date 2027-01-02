"use strict";
// validate-review-verdict/constants.js — the vocabulary and the ceilings of the review verdict.

// The grammar the REVIEWER may answer in. Six verdicts, each with one shape.
const VERDICTS = ["none", "reopen", "sub-of", "make-parent", "sibling", "fix-in-session"];
// `bulk-sub-of` is a route the caller chose (N children under one known parent, no survey); a survey
// never proposes it, but the artifact records it, so it belongs to the ARTIFACT grammar only.
const ARTIFACT_VERDICTS = VERDICTS.concat(["bulk-sub-of"]);
const RELATION_STATUSES = ["resolved", "unresolved"];
const ISSUE_STATES = ["open", "closed"];
// The reviewer's severity vocabulary (#2019), matched case-insensitively; skills/_shared/severity.md
// defines the levels and bin/lib/finding-rules.js (REVIEW_SEVERITIES) maps them to the notes vocabulary.
const REVIEW_SEVERITIES = ["HIGH", "MEDIUM", "LOW", "NOT-DEFECT", "NOT-A-DEFECT"];
const SCHEMA_VERSION = 3;
// SSOT for `same_fix` (does ONE fix resolve both the proposal and the issue the verdict names?):
// a pure function of the verdict, so both producers copy it rather than re-judge it. Prose twin:
// skills/_shared/issue-verdict-cascade.md (drift-checked by bin/check-md-contracts.sh, check same-fix).
// Every parent-attaching verdict names a meta parent that is never implemented against, so it is false.
// Different axis from the confirm gate's G1, which asks how destructive the action is.
const SAME_FIX_BY_VERDICT = {
  none: false,
  reopen: true,
  "fix-in-session": true,
  "sub-of": false,
  "bulk-sub-of": false,
  "make-parent": false,
  sibling: false,
};
const CANDIDATE_MAX = 25;
const REASON_MAX = 500;
const NOTE_REASON_MAX = 120;
// IC-C3 aggregates a CLASS of orphans; one member is not a class.
const MAKE_PARENT_MIN_CHILDREN = 2;

module.exports = {
  VERDICTS, ARTIFACT_VERDICTS, RELATION_STATUSES, ISSUE_STATES, REVIEW_SEVERITIES,
  SCHEMA_VERSION, SAME_FIX_BY_VERDICT,
  CANDIDATE_MAX, REASON_MAX, NOTE_REASON_MAX, MAKE_PARENT_MIN_CHILDREN,
};
