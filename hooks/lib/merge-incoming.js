"use strict";
// detectMergeIncoming(repoDir, stagedPaths): which staged paths are merge-incoming files — paths whose
// index state (blob and mode, or absence) equals MERGE_HEAD's. Returns one of three states and never
// throws: not-merging | merging { mergeHead, paths ⊆ stagedPaths } | undecidable { reason }.
// detectIncomingSince(repoDir, paths, { sinceHead }) → { paths: Set, defaultRef }: which paths main changed since
// sinceHead and this branch did not, by merge, rebase or fast-forward (#3193, #3325); never throws, and
// excludes nothing when git fails. Its rules: docs/architecture/claude-code/review-baseline.md.
// The merge state itself comes from merge-state.js (readMergeState); git inherits GIT_DIR /
// GIT_INDEX_FILE, so the temporary index of a `git commit <paths>` pre-commit (#2507) is compared.

const { readMergeState, runGit, MERGE_STATE, undecidable } = require("./merge-state");
const { originDefaultRef } = require("./origin-default-ref");
const { ownCommitPaths } = require("./merge-incoming/own-commits");

const MERGE_INCOMING_STATE = MERGE_STATE;
const OID_RE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;

const nulList = (stdout) => stdout.split("\0").filter(Boolean);

// The options keep a user's diff.renames and diff.ignoreSubmodules from hiding an old path or a changed gitlink.
function diffPaths(repoDir, revs) {
  const r = runGit(repoDir, ["diff", "--name-only", "-z", "--no-renames", "--ignore-submodules=none", ...revs]);
  return r.ok ? new Set(nulList(r.stdout)) : null;
}

function detect(repoDir, stagedPaths) {
  if (typeof repoDir !== "string" || repoDir === "" || !Array.isArray(stagedPaths)) return undecidable("invalid-argument");
  const ms = readMergeState(repoDir);
  if (ms.state !== MERGE_STATE.MERGING) return ms;
  const mergeHead = ms.mergeHead;
  // ^{commit}: a tree or blob oid in MERGE_HEAD is undecidable, not compared.
  const differing = diffPaths(repoDir, ["--cached", `${mergeHead}^{commit}`]);
  if (!differing) return undecidable("diff-failed");
  return { state: MERGE_STATE.MERGING, mergeHead, paths: new Set(stagedPaths.filter((p) => !differing.has(p))) };
}

function detectMergeIncoming(repoDir, stagedPaths) {
  try {
    return detect(repoDir, stagedPaths);
  } catch {
    return undecidable("exception");
  }
}

function resolveDefaultRef(repoDir) {
  return originDefaultRef((args) => {
    const r = runGit(repoDir, args);
    if (!r.ok && r.status !== 1) throw new Error(`git ${args[0]} failed`);
    return r;
  });
}

// The only merge base, or null on none, several, or a git failure.
function soleMergeBase(repoDir, a, b) {
  const r = runGit(repoDir, ["merge-base", "--all", a, b]);
  const bases = r.ok ? r.stdout.split(/\r?\n/).filter(Boolean) : [];
  return bases.length === 1 ? bases[0] : null;
}

// → { oid, inHead } of the version of main to compare with, or null. inHead: HEAD already holds it (the fork
// point), unlike the MERGE_HEAD of a merge from main in progress.
function mainVersion(repoDir, ref, head) {
  const ms = readMergeState(repoDir);
  if (ms.state === MERGE_STATE.UNDECIDABLE && ms.reason !== "octopus") return null;
  if (ms.state === MERGE_STATE.MERGING) {
    const onMain = runGit(repoDir, ["merge-base", "--is-ancestor", ms.mergeHead, ref]);
    if (onMain.ok) return { oid: ms.mergeHead, inHead: false };
    if (onMain.status !== 1) return null;
  }
  const oid = soleMergeBase(repoDir, head, ref);
  return oid && { oid, inHead: true };
}

function incomingSince(repoDir, wanted, ref, sinceHead) {
  const headRev = runGit(repoDir, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  const head = headRev.stdout.trim();
  if (!headRev.ok || !OID_RE.test(head)) return [];
  const main = mainVersion(repoDir, ref, head);
  const base = main && soleMergeBase(repoDir, sinceHead, main.oid);
  const byMain = base && diffPaths(repoDir, [base, main.oid]);
  let found = byMain ? wanted.filter((p) => byMain.has(p)) : [];
  for (const side of main && main.inHead ? ["--cached", head] : ["--cached"]) {
    if (found.length === 0) return [];
    const differing = diffPaths(repoDir, [side, main.oid]);
    if (!differing) return [];
    found = found.filter((p) => !differing.has(p));
  }
  if (found.length === 0) return [];
  const own = ownCommitPaths(repoDir, { sinceHead, base, main: main.oid, head });
  return own ? found.filter((p) => !own.has(p)) : [];
}

function detectIncomingSince(repoDir, paths, opts = {}) {
  const none = (defaultRef) => ({ paths: new Set(), defaultRef });
  try {
    if (typeof repoDir !== "string" || repoDir === "" || !paths || typeof paths[Symbol.iterator] !== "function") return none(null);
    const wanted = [...new Set(paths)];
    if (wanted.length === 0) return none(null);
    const ref = resolveDefaultRef(repoDir);
    // A local branch cannot show that origin's default branch holds the change.
    if (!ref || ref.startsWith("refs/heads/") || !OID_RE.test(String(opts.sinceHead))) return none(ref);
    return { paths: new Set(incomingSince(repoDir, wanted, ref, opts.sinceHead)), defaultRef: ref };
  } catch {
    return none(null);
  }
}

module.exports = { detectMergeIncoming, detectIncomingSince, MERGE_INCOMING_STATE };
