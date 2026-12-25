"use strict";
// Re-review scope (#2327, #3143): which staged tests a repeat /review-tests must read.
// Pure functions — no I/O. bin/select-review-scope.js owns the git/state reads.
// REASON vocabulary (SSOT) — full: no-record (no valid v3 recorded manifest, and no change or Dropped path
// since a reviewed version recorded outside it), no-state (set by the CLI). delta: tests-only (changed tests are reviewed; the rest is paths-only inventory), dropped-pending
// (tests an earlier round could not send are reviewed next to the changed ones, #2929). unchanged:
// no-change (an empty change set; the detail plan is not a scope input, #2929).

const { isReviewScopePath, isValidRecordedManifest, ABSENT } = require("./review-tests-evidence");

const MANIFEST_KEY = "review_scope_manifest";
// Only the workflow_init downstream reset starts a new run. The RESET_FROM clear
// (reset-handler) and the write_code reopen keep the record for the delta.
const DISCARDING_CLEAR_ORIGIN = "workflow-init-downstream-reset";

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

// { scope: "full"|"delta"|"unchanged", reason, review, deleted, inventory } — repo-relative paths. A "-" path is
// never reviewed or inventoried; full scope lists the current "-" paths in deleted. current.incoming
// (the merge-incoming paths of the verify side) leaves the recorded side too (#3193 D5). current.dropped: the
// paths still to be sent; one without an entry in files is ignored. current.versioned: a reviewed version is
// recorded outside the manifest; without a valid manifest, current.changed (the paths changed since that version)
// and the Dropped ones make the delta. With neither it stays full: "unchanged" would read as an approval that an
// unaccepted round never gave.
function decideReviewScope(recorded, current) {
  const cur = inScope(current && current.files);
  const tests = Object.keys(cur).filter((p) => cur[p] !== ABSENT).sort();
  const gone = Object.keys(cur).filter((p) => cur[p] === ABSENT).sort();
  const full = (reason) => ({ scope: "full", reason, review: tests, deleted: gone, inventory: [] });

  const dropped = ((current && current.dropped) || []).filter((p) => p in cur);
  const valid = isValidRecordedManifest(recorded);
  const changed = valid ? [] : ((current && current.changed) || []).filter((p) => p in cur);
  const toSend = [...dropped, ...changed];
  if (!valid && !(toSend.length && current.versioned)) return full("no-record");
  const incoming = new Set((current && current.incoming) || []);
  const before = valid ? inScope(recorded.files, incoming) : cur;
  const d = changeSet(before, cur);
  const sortedSet = (list) => Array.from(new Set(list)).sort();
  const review = sortedSet([...d.added, ...d.modified, ...toSend.filter((p) => present(cur, p))]);
  // A test never recorded can still be deleted; it has no other place to surface (#3193 D1).
  const deleted = sortedSet([...d.deleted, ...gone.filter((p) => !(p in before) && !incoming.has(p)),
    ...toSend.filter((p) => !present(cur, p))]);
  if (review.length + deleted.length === 0) {
    return { scope: "unchanged", reason: "no-change", review: [], deleted: [], inventory: tests };
  }
  const reviewSet = new Set(review);
  return {
    scope: "delta",
    reason: dropped.length ? "dropped-pending" : "tests-only",
    review,
    deleted,
    inventory: tests.filter((p) => !reviewSet.has(p)),
  };
}

module.exports = { latestRecordedManifest, decideReviewScope, changeSet, inScope };
