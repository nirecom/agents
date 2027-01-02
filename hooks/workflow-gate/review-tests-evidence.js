"use strict";
// Review-scope evidence for review_tests (#833, #2327, #3143, #3193): the test paths the index
// changes against a base head as a per-file { path: blobOid | "-" } manifest plus the detail-plan
// hash (manifest v3 { v, head, files, detail }), and their 16-hex digest. Shared by the commit gate,
// the review-tests sentinel handler, the write_code completion reopen and the re-review selector.
//
// Scope: every changed test path for which isReviewScopeExcludedPath is false, minus the paths brought
// in from the default branch since the base (detectIncomingSince). A path absent from the index
// is "-"; a conflicted one is an error. detail is "none" unless the detail step is complete.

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
  const { status, path: abs } = require("../lib/approved-detail").approvedDetailPath(sessionId);
  if (status === "none") return "none";
  if (status !== "present") return null;
  try {
    return crypto.createHash("sha256").update(ownPartOf(sessionId, fs.readFileSync(abs))).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

// The plan without the other release parts' text (#2581); the whole file when none is declared or it cannot be read
// apart, which can only make the evidence stale.
function ownPartOf(sessionId, bytes) {
  try {
    const { totalParts, currentPart } = require("../workflow-state/release-parts");
    const state = require("../workflow-state/state-io").readState(sessionId);
    if (totalParts(state) === 0) return bytes;
    return require("../workflow-state/release-parts/plan-form").textOfPart(bytes.toString("utf8"), currentPart(state));
  } catch {
    return bytes;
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

const OID_RE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;
// The index value of a review-scope path absent from the index (deleted against the base head).
const ABSENT = "-";

// Current HEAD oid, or null on an unborn branch.
function currentHead(repoDir) {
  try {
    return Buffer.from(git(repoDir, ["rev-parse", "--verify", "-q", "HEAD"])).toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

// The empty tree in the repo's object format: the base of a record taken on an unborn branch.
function emptyTree(repoDir) {
  return Buffer.from(execFileSync("git", ["hash-object", "-t", "tree", "--stdin"], {
    cwd: repoDir, encoding: "buffer", timeout: 5000, input: "", stdio: ["pipe", "pipe", "pipe"],
  })).toString("utf8").trim();
}

// A null head (unborn at record time) is readable. Throws when git gave no exit code (a timeout, a failed
// start): that says nothing about the head.
function isHeadReadable(repoDir, head) {
  if (head === null) return true;
  try {
    git(repoDir, ["cat-file", "-e", `${head}^{commit}`]);
    return true;
  } catch (e) {
    if (e && typeof e.status === "number") return false;
    throw e;
  }
}

// → { stage0: Map<path, oid>, unmerged: Set<path> } from one whole-index read (no per-path argv,
// so no command-line length limit); -z keeps non-ASCII paths unquoted.
function readIndex(repoDir) {
  const stage0 = new Map();
  const unmerged = new Set();
  for (const row of Buffer.from(git(repoDir, ["ls-files", "-s", "-z"])).toString("utf8").split("\0")) {
    const m = row.match(/^\d+ ([0-9a-f]+) (\d)\t(.+)$/);
    if (!m) continue;
    if (m[2] === "0") stage0.set(m[3], m[1]);
    else unmerged.add(m[3]);
  }
  return { stage0, unmerged };
}

// { ok: true, head, files, detail, mergeExcluded, incoming } (files may be empty) or { ok: false, error }
// on a git failure or an unreadable detail, so "nothing staged" and "cannot tell" stay distinguishable.
// head is the diff base: baseHead when given (verify side), else the current HEAD (record side, #3193 D2).
// The verify side also takes the paths baseHead..HEAD commits changed. extraPaths (recorded) join too, so a recorded test now equal to the base (absent on
// both sides included) still compares, and one incoming detection drops a set from both sides (D5).
function computeReviewScopeManifest(repoDir, { sessionId, baseHead, extraPaths, withDetail = true } = {}) {
  if (!repoDir) return { ok: false, error: "no repository directory" };
  const detail = withDetail === false ? "none" : detailElement(sessionId);
  if (detail === null) return { ok: false, error: "detail-unreadable" };
  try {
    const head = baseHead !== undefined ? baseHead : currentHead(repoDir);
    const names = (args) => Buffer.from(git(repoDir, args)).toString("utf8").split("\0").filter((p) => p && isReviewScopePath(p));
    const changed = names(["diff", "--cached", "--name-only", "--no-renames", "-z", head || emptyTree(repoDir)]);
    // A test a later commit added and the index then dropped is in neither tree diff side: "-" it.
    if (baseHead) for (const p of names(["diff", "--name-only", "--no-renames", "-z", baseHead, "HEAD"])) if (!changed.includes(p)) changed.push(p);
    const files = {};
    const union = new Set(changed.concat((extraPaths || []).filter(isReviewScopePath)));
    if (union.size === 0) return { ok: true, head, files, detail, mergeExcluded: 0, incoming: [] };
    const { detectIncomingSince } = require("../lib/merge-incoming");
    const incoming = detectIncomingSince(String(repoDir), union, { sinceHead: head }).paths;
    const paths = [...union].filter((p) => !incoming.has(p));
    const mergeExcluded = changed.filter((p) => incoming.has(p)).length;
    const done = { ok: true, head, files, detail, mergeExcluded, incoming: [...incoming].sort() };
    if (paths.length === 0) return done;
    const { stage0, unmerged } = readIndex(repoDir);
    for (const p of paths) {
      if (stage0.has(p)) files[p] = stage0.get(p);
      else if (unmerged.has(p)) return { ok: false, error: `no index entry for ${p}` };
      else files[p] = ABSENT;
    }
    return done;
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

// { ok, fingerprint, testCount, files, detail, head, incoming }; testCount counts "-" entries too.
function computeReviewScopeFingerprint(repoDir, opts) {
  const m = computeReviewScopeManifest(repoDir, opts);
  if (!m.ok) return { ok: false, error: m.error, fingerprint: null, testCount: 0 };
  return {
    ok: true,
    fingerprint: fingerprintOfScope(m),
    testCount: Object.keys(m.files).length,
    files: m.files,
    detail: m.detail,
    head: m.head,
    incoming: m.incoming,
  };
}

function isValidRecordedManifest(rec) {
  return !!rec && typeof rec === "object" && rec.v === 3 && (rec.head === null || (typeof rec.head === "string" && OID_RE.test(rec.head))) &&
    typeof rec.detail === "string" && !!rec.files && typeof rec.files === "object" && !Array.isArray(rec.files);
}

// Verify side (#3193 D2/D3, #3325): diff from the recorded v3 head, an ancestor of HEAD or not. With no valid
// record, or an unreadable head (flagged headUnreadable: stale, select full), the record side's basis stands.
function computeVerifySide(repoDir, rec, opts = {}, compute = computeReviewScopeFingerprint) {
  if (!isValidRecordedManifest(rec)) return compute(repoDir, opts);
  let readable;
  try {
    readable = isHeadReadable(repoDir, rec.head);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).split("\n")[0], fingerprint: null, testCount: 0 };
  }
  if (!readable) return { ...compute(repoDir, opts), headUnreadable: true };
  return compute(repoDir, { ...opts, baseHead: rec.head, extraPaths: Object.keys(rec.files) });
}

function withoutPaths(files, drop) {
  const out = {};
  for (const p of Object.keys(files || {})) if (!drop.has(p)) out[p] = files[p];
  return out;
}

// Freshness SSOT shared by the commit gate and the write_code completion reopen. Order: unavailable →
// no-tests → missing → head-unreadable → match | stale. current.incoming leaves both sides (D5).
function evaluateReviewScopeFreshness(stepState, current) {
  if (!current || current.ok !== true) return { fresh: false, reason: "unavailable" };
  if (current.testCount === 0 && (current.detail || "none") === "none") return { fresh: true, reason: "no-tests" };
  const rec = stepState && stepState.review_scope_manifest;
  if (!isValidRecordedManifest(rec)) return { fresh: false, reason: "missing" };
  if (current.headUnreadable) return { fresh: false, reason: "stale", detail: "recorded-head-unreadable" };
  if (current.head !== undefined && current.head !== rec.head) return { fresh: false, reason: "stale" };
  const currentFp = current.fingerprint || fingerprintOfManifest(current.files || {}, current.detail);
  const recFiles = withoutPaths(rec.files, new Set(current.incoming || []));
  return fingerprintOfManifest(recFiles, rec.detail) === currentFp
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
  computeVerifySide,
  isValidRecordedManifest,
  evaluateReviewScopeFreshness,
  ABSENT,
};
