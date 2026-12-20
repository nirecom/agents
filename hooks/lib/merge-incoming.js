"use strict";
// detectMergeIncoming(repoDir, stagedPaths): which staged paths are merge-incoming files — paths whose
// index state (blob and mode, or absence) equals MERGE_HEAD's. Returns one of three states and never
// throws: not-merging | merging { mergeHead, paths ⊆ stagedPaths } | undecidable { reason }.
// The merge state itself comes from merge-state.js (readMergeState); git inherits GIT_DIR /
// GIT_INDEX_FILE, so the temporary index of a `git commit <paths>` pre-commit (#2507) is compared.
// The diff peels the oid with ^{commit}: a tree or blob oid in MERGE_HEAD is undecidable (diff-failed).

const { readMergeState, runGit, MERGE_STATE, undecidable } = require("./merge-state");
const { originDefaultRef } = require("./origin-default-ref");

const MERGE_INCOMING_STATE = MERGE_STATE;

const nulList = (stdout) => stdout.split("\0").filter(Boolean);

function detect(repoDir, stagedPaths) {
  if (typeof repoDir !== "string" || repoDir === "" || !Array.isArray(stagedPaths)) return undecidable("invalid-argument");
  const ms = readMergeState(repoDir);
  if (ms.state !== MERGE_STATE.MERGING) return ms;
  const mergeHead = ms.mergeHead;
  // --ignore-submodules=none: a user's diff.ignoreSubmodules must not hide a changed gitlink.
  const diff = runGit(repoDir, ["diff", "--cached", "--name-only", "-z", "--no-renames", "--ignore-submodules=none", `${mergeHead}^{commit}`]);
  if (!diff.ok) return undecidable("diff-failed");
  const differing = new Set(nulList(diff.stdout));
  return { state: MERGE_STATE.MERGING, mergeHead, paths: new Set(stagedPaths.filter((p) => !differing.has(p))) };
}

function detectMergeIncoming(repoDir, stagedPaths) {
  try {
    return detect(repoDir, stagedPaths);
  } catch {
    return undecidable("exception");
  }
}

// Merge pairs (M, P): the in-progress (MERGE_HEAD, HEAD), then every two-parent merge in
// sinceHead..HEAD as (second parent, first parent). An octopus or undecidable MERGE_HEAD adds none.
function mergePairs(repoDir, sinceHead) {
  const pairs = [];
  const ms = readMergeState(repoDir);
  if (ms.state === MERGE_STATE.MERGING) pairs.push({ m: ms.mergeHead, p: "HEAD" });
  const range = typeof sinceHead === "string" && sinceHead !== "" ? `${sinceHead}..HEAD` : "HEAD";
  const log = runGit(repoDir, ["rev-list", "--merges", "--parents", range]);
  if (!log.ok) return pairs;
  for (const line of log.stdout.split(/\r?\n/)) {
    const oids = line.trim().split(/\s+/).filter(Boolean);
    if (oids.length === 3) pairs.push({ m: oids[2], p: oids[1] });
  }
  return pairs;
}

function pairIncoming(repoDir, ref, pair, wanted) {
  if (!runGit(repoDir, ["merge-base", "--is-ancestor", pair.m, ref]).ok) return [];
  const base = runGit(repoDir, ["merge-base", "--all", pair.p, pair.m]);
  const bases = base.ok ? base.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  if (bases.length !== 1) return [];
  const changed = runGit(repoDir, ["diff", "--name-only", "--no-renames", "-z", bases[0], pair.m]);
  if (!changed.ok) return [];
  const byM = new Set(nulList(changed.stdout));
  const idx = runGit(repoDir, ["diff", "--cached", "--name-only", "-z", "--no-renames", "--ignore-submodules=none", `${pair.m}^{commit}`]);
  if (!idx.ok) return [];
  const differing = new Set(nulList(idx.stdout));
  return wanted.filter((p) => byM.has(p) && !differing.has(p));
}

// detectIncomingSince(repoDir, paths, { sinceHead }) (#3193 D4) → { paths: Set, defaultRef }; never throws.
// A pair counts only when M is reachable from origin's default ref; a path is incoming when M changed
// it against the single merge base of P and M and the index state equals M's. No default ref → none.
function detectIncomingSince(repoDir, paths, opts = {}) {
  const found = new Set();
  try {
    if (typeof repoDir !== "string" || repoDir === "" || !paths || typeof paths[Symbol.iterator] !== "function") return { paths: found, defaultRef: null };
    const wanted = [...new Set(paths)];
    if (wanted.length === 0) return { paths: found, defaultRef: null };
    const ref = originDefaultRef((args) => {
      const r = runGit(repoDir, args);
      return { status: r.ok ? 0 : 1, stdout: r.stdout };
    });
    if (!ref) return { paths: found, defaultRef: null };
    for (const pair of mergePairs(repoDir, opts.sinceHead)) {
      for (const p of pairIncoming(repoDir, ref, pair, wanted)) found.add(p);
    }
    return { paths: found, defaultRef: ref };
  } catch {
    return { paths: found, defaultRef: null };
  }
}

module.exports = { detectMergeIncoming, detectIncomingSince, MERGE_INCOMING_STATE };
