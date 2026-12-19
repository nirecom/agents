"use strict";
// Re-review scope (#2327, #3143): which staged tests a repeat /review-tests must read.
// Pure functions — no I/O. bin/select-review-scope.js owns the git/state reads.
// REASON vocabulary (SSOT) — full: no-record (no valid v3 recorded manifest), detail-changed (the
// detail-plan hash moved), explicit-rereview (empty change set), no-state (set by the CLI),
// large-change (review set > LARGE_CHANGE_REVIEW_RATIO of the staged tests). delta: tests-only
// (changed tests are reviewed; the rest is paths-only inventory).

const { isReviewScopePath, isValidRecordedManifest, ABSENT } = require("./review-tests-evidence");

const MANIFEST_KEY = "review_scope_manifest";
// Only the workflow_init downstream reset starts a new run. The RESET_FROM clear
// (reset-handler) and the write_code reopen keep the record for the delta.
const DISCARDING_CLEAR_ORIGIN = "workflow-init-downstream-reset";
const LARGE_CHANGE_REVIEW_RATIO = 0.5;

// The latest non-null review_scope_manifest annotation still in force, or null.
function latestRecordedManifest(events) {
  let latest = null;
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.step !== "review_tests") continue;
    if (ev.kind === "step_annotations_cleared" && ev.origin === DISCARDING_CLEAR_ORIGIN) {
      latest = null;
    } else if (ev.kind === "step_annotation" && ev.key === MANIFEST_KEY) {
      latest = ev.value == null ? null : ev.value;
    }
  }
  return latest;
}

// The review-scope entries of files, "-" (no index entry) included; drop: paths to leave out.
function inScope(files, drop = new Set()) {
  const out = {};
  for (const [p, oid] of Object.entries(files || {})) {
    if (isReviewScopePath(p) && !drop.has(p)) out[p] = oid;
  }
  return out;
}

const present = (files, p) => p in files && files[p] !== ABSENT;

// Per-file change set D between the recorded and the current manifest; "-" reads as absent (#3193 D1).
function changeSet(recordedFiles, currentFiles) {
  const added = [];
  const modified = [];
  const deleted = [];
  for (const p of Object.keys(currentFiles)) {
    if (!present(currentFiles, p)) continue;
    if (!present(recordedFiles, p)) added.push(p);
    else if (recordedFiles[p] !== currentFiles[p]) modified.push(p);
  }
  for (const p of Object.keys(recordedFiles)) {
    if (present(recordedFiles, p) && !present(currentFiles, p)) deleted.push(p);
  }
  return { added, modified, deleted };
}

// { scope: "full"|"delta", reason, review, deleted, inventory } — repo-relative paths. A "-" path is
// never reviewed or inventoried; full scope lists the current "-" paths in deleted. current.incoming
// (the merge-incoming paths of the verify side) leaves the recorded side too (#3193 D5).
function decideReviewScope(recorded, current) {
  const cur = inScope(current && current.files);
  const tests = Object.keys(cur).filter((p) => cur[p] !== ABSENT).sort();
  const gone = Object.keys(cur).filter((p) => cur[p] === ABSENT).sort();
  const full = (reason) => ({ scope: "full", reason, review: tests, deleted: gone, inventory: [] });

  if (!isValidRecordedManifest(recorded)) return full("no-record");
  if (recorded.detail !== ((current && current.detail) || "none")) return full("detail-changed");
  const d = changeSet(inScope(recorded.files, new Set((current && current.incoming) || [])), cur);
  const review = [...d.added, ...d.modified].sort();
  if (review.length + d.deleted.length === 0) return full("explicit-rereview");
  if (review.length > tests.length * LARGE_CHANGE_REVIEW_RATIO) return full("large-change");
  const reviewSet = new Set(review);
  return {
    scope: "delta",
    reason: "tests-only",
    review,
    deleted: d.deleted.sort(),
    inventory: tests.filter((p) => !reviewSet.has(p)),
  };
}

module.exports = { LARGE_CHANGE_REVIEW_RATIO, latestRecordedManifest, decideReviewScope, changeSet, inScope };
