"use strict";
// Review-scope evidence for review_tests (#833, #2327, #3143): the staged tests as a
// per-file { path: blobOid } manifest plus the detail-plan hash (manifest v2), and
// their 16-hex digest. Shared by the commit gate, the review-tests sentinel handler,
// the write_code completion reopen and the re-review scope selector.
//
// Scope: every staged test path (`--diff-filter=d`, so deletions never reach the OID
// lookup — issue #1068) for which isReviewScopeExcludedPath is false, minus the
// merge-incoming paths during a merge (#2842: index equals MERGE_HEAD; an undecidable
// merge state excludes nothing). detail is "none" unless the detail step is complete.

const { execFileSync } = require("../lib/limited-child-process");
const crypto = require("crypto");
const fs = require("fs");

function toSlash(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

// SSOT for paths outside the review scope: docs/, the append-only record set
// (isProtectedPath owns its patterns — never duplicated here), and the root README.md.
// isProtectedPath is required lazily and only for .md paths (the record set is .md-only),
// so the review loop can load this file standalone for the common non-.md scope.
function isReviewScopeExcludedPath(p) {
  const norm = toSlash(p);
  if (!norm) return true;
  if (norm.startsWith("docs/") || norm === "README.md") return true;
  if (!/\.md$/i.test(norm)) return false;
  return require("../lib/history-path-check").isProtectedPath(norm);
}

function isReviewScopeTestPath(p) {
  const norm = toSlash(p);
  return norm.startsWith("tests/") || norm.startsWith("test/");
}

function isReviewScopePath(p) {
  return !isReviewScopeExcludedPath(p) && isReviewScopeTestPath(p);
}

// "none" | 16-hex plan hash | null (unreadable: no session, or a complete step without its plan).
function detailElement(sessionId) {
  const { SESSION_ID_VALID_RE, readState } = require("../workflow-state/state-io/core");
  if (typeof sessionId !== "string" || !SESSION_ID_VALID_RE.test(sessionId)) return null;
  const state = readState(sessionId);
  const step = state && state.steps && state.steps.detail;
  if (!step || step.status !== "complete") return "none";
  const { ownedArtifactPath, artifactPresence } = require("../lib/diff-fingerprint");
  const { getWorkflowPlansDir } = require("../lib/workflow-plans-dir");
  const { toWindowsPath } = require("../lib/branch-diff");
  try {
    const abs = ownedArtifactPath(toWindowsPath(getWorkflowPlansDir()), sessionId, "detail");
    if (!abs || artifactPresence(abs) !== "present") return null;
    return crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex").slice(0, 16);
  } catch (_) {
    return null;
  }
}

function git(repoDir, args) {
  return execFileSync("git", args, {
    cwd: repoDir,
    encoding: "buffer",
    timeout: 5000,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

// → { paths, mergeState, excluded }: paths minus the merge-incoming ones when merging;
// not-merging / undecidable pass the input through. merge-incoming is required lazily so the
// review loop can still load this file standalone.
function dropMergeIncomingPaths(repoDir, paths) {
  const { detectMergeIncoming, MERGE_INCOMING_STATE } = require("../lib/merge-incoming");
  const r = detectMergeIncoming(String(repoDir), paths);
  if (r.state !== MERGE_INCOMING_STATE.MERGING) return { paths, mergeState: r.state, excluded: 0 };
  const kept = paths.filter((p) => !r.paths.has(p));
  return { paths: kept, mergeState: r.state, excluded: paths.length - kept.length };
}

// { ok: true, files, detail, mergeExcluded } (files may be empty) or { ok: false, error } on a
// git failure or an unreadable detail, so "nothing staged" and "cannot tell" stay distinguishable.
function computeReviewScopeManifest(repoDir, { sessionId } = {}) {
  if (!repoDir) return { ok: false, error: "no repository directory" };
  const detail = detailElement(sessionId);
  if (detail === null) return { ok: false, error: "detail-unreadable" };
  try {
    const out = git(repoDir, ["diff", "--cached", "--name-only", "--diff-filter=d", "-z"]);
    const staged = Buffer.from(out).toString("utf8").split("\0")
      .filter((p) => p && isReviewScopePath(p));
    const files = {};
    if (staged.length === 0) return { ok: true, files, detail, mergeExcluded: 0 };
    const { paths, excluded: mergeExcluded } = dropMergeIncomingPaths(repoDir, staged);
    if (paths.length === 0) return { ok: true, files, detail, mergeExcluded };
    // One whole-index read (no per-path argv, so no command-line length limit);
    // -z keeps non-ASCII paths unquoted. Stage 0 only: a conflicted path has no OID.
    const index = new Map();
    const ls = git(repoDir, ["ls-files", "-s", "-z"]);
    for (const row of Buffer.from(ls).toString("utf8").split("\0")) {
      const m = row.match(/^\d+ ([0-9a-f]+) 0\t(.+)$/);
      if (m) index.set(m[2], m[1]);
    }
    for (const p of paths) {
      if (!index.has(p)) return { ok: false, error: `no index entry for ${p}` };
      files[p] = index.get(p);
    }
    return { ok: true, files, detail, mergeExcluded };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).split("\n")[0] };
  }
}

function fingerprintOfManifest(files, detail = "none") {
  const rows = Object.keys(files || {}).map((p) => `${p}\t${files[p]}`);
  rows.sort();
  rows.push(`detail\t${detail}`);
  return crypto.createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 16);
}

// null only for an empty scope: no staged test and detail "none".
function fingerprintOfScope(m) {
  const detail = m.detail || "none";
  if (Object.keys(m.files || {}).length === 0 && detail === "none") return null;
  return fingerprintOfManifest(m.files, detail);
}

// { ok, fingerprint, testCount, files, detail }.
function computeReviewScopeFingerprint(repoDir, opts) {
  const m = computeReviewScopeManifest(repoDir, opts);
  if (!m.ok) return { ok: false, error: m.error, fingerprint: null, testCount: 0 };
  return {
    ok: true,
    fingerprint: fingerprintOfScope(m),
    testCount: Object.keys(m.files).length,
    files: m.files,
    detail: m.detail,
  };
}

function isValidRecordedManifest(rec) {
  return !!rec && typeof rec === "object" && rec.v === 2 && typeof rec.detail === "string" &&
    !!rec.files && typeof rec.files === "object" && !Array.isArray(rec.files);
}

// Freshness SSOT shared by the commit gate and the write_code completion reopen.
// Order: unavailable → no-tests → missing → match | stale.
function evaluateReviewScopeFreshness(stepState, current) {
  if (!current || current.ok !== true) return { fresh: false, reason: "unavailable" };
  if (current.testCount === 0 && (current.detail || "none") === "none") return { fresh: true, reason: "no-tests" };
  const rec = stepState && stepState.review_scope_manifest;
  if (!isValidRecordedManifest(rec)) return { fresh: false, reason: "missing" };
  const currentFp = current.fingerprint || fingerprintOfManifest(current.files || {}, current.detail);
  return fingerprintOfManifest(rec.files, rec.detail) === currentFp
    ? { fresh: true, reason: "match" }
    : { fresh: false, reason: "stale" };
}

module.exports = {
  isReviewScopeExcludedPath,
  isReviewScopeTestPath,
  isReviewScopePath,
  dropMergeIncomingPaths,
  computeReviewScopeManifest,
  fingerprintOfManifest,
  fingerprintOfScope,
  computeReviewScopeFingerprint,
  isValidRecordedManifest,
  evaluateReviewScopeFreshness,
};
