"use strict";
// bin/lib/test-review-input/index-record.js — the test-review side of the review baseline (#2929
// Steps 3/4): its reviewed versions are index blobs of review-scope paths.
const fs = require("fs");
const { run, openRepo } = require("../review-baseline/git");
const {
  BaselineError, READ_HINT, WRITE_HINT, readBaseline, readDroppedOrFail, clearPendingDropped, writeSent,
} = require("../review-baseline/store");
const { sentPath } = require("../review-baseline/records");
const { resolveMergeBase } = require("../../../hooks/lib/branch-diff");
const { detectIncomingSince } = require("../../../hooks/lib/merge-incoming");
const { isReviewScopePath } = require("../../../hooks/workflow-gate/review-tests-evidence");

const FORMAT = "test-review";

function git(wt, args, kind = "read") {
  const r = run(args, { cwd: wt });
  if (r.status !== 0) {
    const hint = kind === "read" ? READ_HINT : WRITE_HINT;
    throw new BaselineError(kind, `review-baseline: git ${args[0]} failed (${r.err.trim()}); ${hint}`);
  }
  return r.out;
}

const zList = (text) => text.split("\0").filter(Boolean);

// indexChanges(wt, record) -> {changed, incoming}: review-scope paths whose index entry differs from
// the record, split into the session's own and the merge-incoming ones.
function indexChanges(wt, record) {
  const all = zList(git(wt, ["diff", "--cached", "--no-renames", "--name-only", "-z", record.tree, "--"])).filter(isReviewScopePath);
  const incoming = detectIncomingSince(wt, all, { sinceHead: record.head }).paths;
  return { changed: all.filter((p) => !incoming.has(p)), incoming: all.filter((p) => incoming.has(p)) };
}

// changesSinceReviewed(sid, wt) — indexChanges against the test-review record; empty without one.
function changesSinceReviewed(sid, wt) {
  const record = readBaseline({ sid, format: FORMAT, cwd: wt });
  return record ? indexChanges(wt, record) : { changed: [], incoming: [] };
}

// indexEntries(wt) -> {path: {mode, oid}} of the whole index.
function indexEntries(wt) {
  const index = {};
  for (const rec of zList(git(wt, ["ls-files", "-s", "-z"]))) {
    const m = rec.match(/^(\d+) ([0-9a-f]+) \d\t(.*)$/s);
    if (m) index[m[3]] = { mode: m[1], oid: m[2] };
  }
  return index;
}

// droppedToSend(wt, record, paths) -> the Dropped paths whose index version is not the recorded one, and those neither
// holds that are at the merge base: the record took them out, so the deletion was never reviewed.
function droppedToSend(wt, record, paths) {
  const index = indexEntries(wt);
  const isGone = (p) => !index[p] && !record.entries[p];
  const atBase = paths.some(isGone) ? new Set(zList(git(wt, ["ls-tree", "-r", "--name-only", "-z", resolveMergeBase(wt) || "HEAD"]))) : new Set();
  return paths.filter((p) => (isGone(p) ? atBase.has(p) : (index[p] ? index[p].oid : "-") !== (record.entries[p] || "-")));
}

// clearRevertedDropped(sid, wt) — removes the pending Dropped record when every path in it is back at the
// recorded version: nothing is left to send. Throws BaselineError on a record it cannot read.
function clearRevertedDropped(sid, wt) {
  const d = readDroppedOrFail(sid, FORMAT);
  if (d.state !== "pending") return;
  const record = readBaseline({ sid, format: FORMAT, cwd: wt });
  if (record && droppedToSend(wt, record, d.record.paths).length === 0) clearPendingDropped(sid, FORMAT);
}

// pendingDroppedOf(sid, wt) -> {dropped, files, versioned}: the Dropped paths still to be sent with their index
// version ("-" = not in the index), and whether a reviewed version is recorded. Empty without a pending
// record. Reads only; throws BaselineError on a record it cannot read.
function pendingDroppedOf(sid, wt) {
  const d = readDroppedOrFail(sid, FORMAT);
  if (d.state !== "pending") return { dropped: [], files: {}, versioned: false };
  const record = readBaseline({ sid, format: FORMAT, cwd: wt });
  const dropped = record ? droppedToSend(wt, record, d.record.paths) : d.record.paths;
  const index = indexEntries(wt);
  const files = {};
  for (const p of dropped) files[p] = index[p] ? index[p].oid : "-";
  return { dropped, files, versioned: Boolean(record) };
}

// recordedChangesOf(sid, wt) -> pendingDroppedOf plus changed: for a session without an accepted manifest,
// what the recorded version alone says is left to review. files covers the changed and the Dropped paths.
function recordedChangesOf(sid, wt) {
  const p = pendingDroppedOf(sid, wt);
  const record = readBaseline({ sid, format: FORMAT, cwd: wt });
  if (!record) return { ...p, changed: [] };
  const { changed } = indexChanges(wt, record);
  const index = indexEntries(wt);
  const files = { ...p.files };
  for (const rel of changed) files[rel] = index[rel] ? index[rel].oid : "-";
  return { dropped: p.dropped, files, versioned: true, changed };
}

function clearSentRecord(sid) {
  fs.rmSync(sentPath(sid, FORMAT, { forWrite: true }), { force: true });
}

// writeSentRecord(sid, wt, paths, {mustRead, dropped, bases, scope}) — what this input sends, at the index version
// ("-" = deleted). mustRead: listed for the reviewer to read itself; dropped: only named, never shown;
// bases: the version each mustRead path is diffed against ("-" = none).
// base_tree is the whole index: without an earlier record, what is not listed counts as unchanged.
function writeSentRecord(sid, wt, paths, { mustRead = [], dropped = [], bases, scope } = {}) {
  openRepo(wt);
  const index = indexEntries(wt);
  const entries = {};
  const modes = {};
  for (const p of paths) {
    entries[p] = index[p] ? index[p].oid : "-";
    if (index[p]) modes[p] = index[p].mode;
  }
  const head = run(["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: wt });
  writeSent(sid, FORMAT, {
    entries,
    modes,
    dropped,
    ...(mustRead.length ? { must_read: mustRead } : {}),
    bases,
    scope,
    base_tree: git(wt, ["write-tree"], "write").trim(),
    head: head.status === 0 ? head.out.trim() : null,
  });
}

module.exports = {
  indexChanges, changesSinceReviewed, droppedToSend, clearRevertedDropped, pendingDroppedOf, recordedChangesOf,
  clearSentRecord, writeSentRecord,
};
