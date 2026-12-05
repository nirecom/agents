"use strict";

const { spawnSync } = require("../lib/limited-child-process");
const path = require("path");
const { parseGitCPath, findRepoRoot } = require("./git-repo-detection");
const { isCoveredByEntryList } = require("../lib/path-coverage-match");
const { isOffValue } = require("../lib/off-value");
const { classifyPathNotation } = require("../lib/path-normalize");

// Default ON — only OFF for a recognised off value (padded values stay ON, fail-safe).
function isEnforceWorktreeOn() {
  return !isOffValue(process.env.ENFORCE_WORKTREE);
}

function getProtectedBranches(repoCwd) {
  const override = (process.env.DEFAULT_BRANCHES || "").trim();
  if (override) {
    return override.split(",").map((s) => s.trim()).filter(Boolean);
  }

  const branches = new Set();
  try {
    const r = spawnSync("git", ["symbolic-ref", "refs/remotes/origin/HEAD"], {
      cwd: repoCwd, encoding: "utf8", timeout: 2000,
    });
    if (r.status === 0) {
      const m = (r.stdout || "").trim().match(/refs\/remotes\/origin\/(.+)$/);
      if (m) branches.add(m[1]);
    }
  } catch (e) {}
  for (const c of ["main", "master"]) {
    try {
      const r = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${c}`], {
        cwd: repoCwd, timeout: 2000,
      });
      if (r.status === 0) branches.add(c);
    } catch (e) {}
  }
  try {
    const r = spawnSync("git", ["config", "init.defaultBranch"], {
      cwd: repoCwd, encoding: "utf8", timeout: 2000,
    });
    if (r.status === 0) { const v = (r.stdout || "").trim(); if (v) branches.add(v); }
  } catch (e) {}
  if (branches.size === 0) branches.add("main");
  return [...branches];
}

function getCurrentBranch(repoCwd) {
  try {
    const verify = spawnSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: repoCwd, timeout: 2000 });
    if (verify.status !== 0) return null; // unborn HEAD
    const r = spawnSync("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd: repoCwd, encoding: "utf8", timeout: 2000,
    });
    if (r.status !== 0) return null; // detached HEAD
    return (r.stdout || "").trim() || null;
  } catch (e) {
    return null;
  }
}

// Check if a repo directory is excluded from worktree enforcement.
// Reads the unified ENFORCE_WORKTREE_EXCLUDE (path-coverage). A plain path entry
// covers that repo root and its subtree; glob entries match file paths.
// ENFORCE_WORKTREE_EXCLUDE_REPOS is a deprecated alias, merged in once per process.
function isRepoExcluded(repoDir) {
  const resolved = path.resolve(repoDir);
  return isCoveredByEntryList(process.env.ENFORCE_WORKTREE_EXCLUDE || "", resolved);
}

// Check whether the repo implied by a tool input (via git -C path or CWD) is excluded.
// Returns true if excluded, false otherwise.
function isCommandRepoExcluded(input, cwd) {
  const cmd = (input && input.tool_input && input.tool_input.command) || "";
  const cPath = cmd ? parseGitCPath(cmd) : null;
  // #1840: an MSYS mount -C (/tmp/x on win32) would resolve to C:\tmp\x here; never exclude it.
  if (cPath && classifyPathNotation(cPath).kind === "unnormalizable") return false;
  const repoRoot = cPath ? cPath : findRepoRoot(cwd);
  return !!(repoRoot && isRepoExcluded(repoRoot));
}

module.exports = { isEnforceWorktreeOn, getProtectedBranches, getCurrentBranch, isRepoExcluded, isCommandRepoExcluded };
