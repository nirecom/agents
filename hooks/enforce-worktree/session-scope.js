"use strict";

const fs = require("fs");
const path = require("path");
const { resolveRepoRoot } = require("./git-repo-detection");
const { probeSubdir } = require("./subdir-repo-probe");

// Cache for payload-derived absolute paths for the CURRENT hook invocation.
// Populated once at the dispatch site by setPayloadDerivedPaths(); read by
// getSessionRepoRoots(). Implicitly reset per process (one invocation = one
// process). Issue #321 — payload-derived repo resolution.
let _payloadDerivedPaths = [];


function setPayloadDerivedPaths(paths) {
  _payloadDerivedPaths = (paths || []).filter(Boolean);
}

function _getPayloadDerivedPaths() { return _payloadDerivedPaths.slice(); }

// Returns the set of repo roots considered "in session scope" for gh write commands.
// Composition:
//   - process.cwd() repo root (always included if it resolves to a repo)
//   - Each path listed in ENFORCE_WORKTREE_ADDITIONAL_REPOS (semicolon-separated)
// Behaviour:
//   - Whitespace around entries is trimmed; empty entries are skipped.
//   - Nonexistent paths are silently skipped (not an error).
//   - Paths are passed to git rev-parse via cwd — never to a shell — so
//     metacharacters in env values cannot be exec'd.
function getSessionRepoRoots() {
  const roots = new Set();
  const cwdRoot = resolveRepoRoot(process.cwd());
  if (cwdRoot) roots.add(cwdRoot);
  // Include payload-derived paths from the CURRENT hook invocation (issue #321).
  // Scope is limited to THIS command's explicitly named paths — we do NOT
  // enumerate all linked worktrees of cwdRoot (that would broaden the gh-write
  // guard beyond user intent).
  for (const p of _payloadDerivedPaths) {
    const r = resolveRepoRoot(p);
    if (r) roots.add(r);
  }
  addAdditionalRepoRoots(roots, resolveRepoRoot, { trustFs: true });
  return roots;
}

// createLazySessionRoots() -> a getter that computes getSessionRepoRoots() on its first call and
// returns that same Set afterwards. Valid for one hook invocation only; nothing is persisted.
function createLazySessionRoots() {
  let roots = null;
  return () => {
    if (roots === null) roots = getSessionRepoRoots();
    return roots;
  };
}

// #2649 policy (A): the roots a `git -C <path>` write verdict is judged against —
// the cwd repo plus ENFORCE_WORKTREE_ADDITIONAL_REPOS, WITHOUT the payload-derived
// paths. Judging an explicit -C path against a set that already contains it makes
// every external -C target look like a session repo.
function getNarrowedSessionRoots(resolve = resolveRepoRoot) {
  const roots = new Set();
  const cwdRoot = resolve(process.cwd());
  if (cwdRoot) roots.add(cwdRoot);
  addAdditionalRepoRoots(roots, resolve, { trustFs: false });
  return roots;
}

// Adds each ENFORCE_WORKTREE_ADDITIONAL_REPOS entry's root (one resolve call per entry). An entry
// that is not a repo has its immediate subdirectories classified by probeSubdir (#3236):
//   none        — skipped with no resolve call (fs proved git would find no repo there);
//   repo        — trustFs true (session roots): added from the fs; trustFs false (narrowed
//                 roots): handed to resolve, whose own semantics decide;
//   undecidable — always handed to resolve.
function addAdditionalRepoRoots(roots, resolve = resolveRepoRoot, { trustFs = false } = {}) {
  const extra = (process.env.ENFORCE_WORKTREE_ADDITIONAL_REPOS || "")
    .split(";").map((s) => s.trim()).filter(Boolean);
  for (const dir of extra) {
    let resolved;
    try { resolved = path.resolve(dir); } catch (e) { continue; }
    if (!fs.existsSync(resolved)) continue;
    const root = resolve(resolved);
    if (root) {
      roots.add(root);
    } else {
      // Not a git repo itself — scan immediate subdirectories (depth 1).
      try {
        for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          addSubdirRoot(roots, path.join(resolved, entry.name), resolve, trustFs);
        }
      } catch (e) { /* skip non-readable dirs */ }
    }
  }
}

function addSubdirRoot(roots, subdir, resolve, trustFs) {
  const probe = probeSubdir(subdir);
  if (probe === "none") return;
  if (trustFs && probe && probe.kind === "repo") {
    roots.add(probe.root);
    return;
  }
  const sub = resolve(subdir);
  if (sub) roots.add(sub);
}

module.exports = {
  setPayloadDerivedPaths, _getPayloadDerivedPaths, getSessionRepoRoots, getNarrowedSessionRoots,
  addAdditionalRepoRoots, createLazySessionRoots,
};
