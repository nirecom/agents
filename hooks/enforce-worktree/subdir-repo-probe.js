"use strict";
// hooks/enforce-worktree/subdir-repo-probe.js — classifies one subdirectory of a non-repo
// ENFORCE_WORKTREE_ADDITIONAL_REPOS entry without a git spawn (#3236). fs decides only the layouts
// where it agrees with git; every other layout is "undecidable" and goes to git. lstat only, so a
// symlink is never followed; any read failure other than ENOENT is undecidable, never "none".
// Contract: docs/architecture/claude-code/settings/enforce-worktree.md (Additional repos).

const fs = require("fs");
const path = require("path");
const { gitCommonDir, samePath, realpathOrNull } = require("../lib/checkout-identity");
const { normalizeCwd } = require("../lib/path-normalize");
const { normalizeForCompare } = require("./git-repo-detection");

// Variables that change how git discovers or validates a repository; any one set disables the probe.
const DISCOVERY_ENV = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM", "GIT_OBJECT_DIRECTORY",
];

const NONE = "none";
const UNDECIDABLE = "undecidable";

function discoveryEnvSet() {
  return DISCOVERY_ENV.some((k) => process.env[k] !== undefined);
}

// lstatOf(p) -> fs.Stats | "missing" (ENOENT) | "error" (any other failure).
function lstatOf(p) {
  try {
    return fs.lstatSync(p);
  } catch (e) {
    return e && e.code === "ENOENT" ? "missing" : "error";
  }
}

// core.worktree, a true-ish core.bare, or an include can move the work tree away from the layout.
// extensions.worktreeConfig makes git also read a per-worktree config.worktree, so it is left to git.
function configMovesWorkTree(dotGit) {
  let text;
  try {
    text = fs.readFileSync(path.join(dotGit, "config"), "utf8");
  } catch (e) {
    return !(e && e.code === "ENOENT");
  }
  if (/^\s*worktree\s*(=|$)/im.test(text) || /^\s*\[\s*include/im.test(text)) return true;
  if (/^\s*worktreeconfig\s*(=|$)/im.test(text)) return true;
  const bare = /^\s*bare\s*(?:=\s*([^\s#;]*))?/im.exec(text);
  return Boolean(bare) && !/^(false|no|off|0)$/i.test(bare[1] || "");
}

// A config.worktree that exists (or cannot be checked) may carry core.worktree / core.bare.
function hasWorktreeConfigFile(gitDir) {
  return lstatOf(path.join(gitDir, "config.worktree")) !== "missing";
}

// The registered gitdir (`<common>/worktrees/<name>`) a linked worktree's `.git` file names, or null.
function linkedGitDir(dir, dotGit, common) {
  let text;
  try {
    text = fs.readFileSync(dotGit, "utf8");
  } catch {
    return null;
  }
  const m =/^\s*gitdir:\s*(.+?)\s*$/m.exec(text);
  if (m === null) return null;
  const gitdir = realpathOrNull(path.resolve(dir, normalizeCwd(m[1]) || m[1]));
  if (gitdir === null || !samePath(path.dirname(gitdir), path.join(common, "worktrees"))) return null;
  return gitdir;
}

function repoOf(dir) {
  if (gitCommonDir(dir) === null) return UNDECIDABLE;
  try {
    return { kind: "repo", root: normalizeForCompare(fs.realpathSync.native(dir)) };
  } catch {
    return UNDECIDABLE;
  }
}

// A `.git` directory git would reject (no HEAD, objects or refs) is no repo; a commondir file moves
// the objects and refs elsewhere, so it is left to git.
function classifyGitDir(dir, dotGit) {
  if (lstatOf(path.join(dotGit, "commondir")) !== "missing") return UNDECIDABLE;
  let missing = false;
  for (const name of ["HEAD", "objects", "refs"]) {
    const st = lstatOf(path.join(dotGit, name));
    if (st === "error") return UNDECIDABLE;
    if (st === "missing") missing = true;
  }
  if (missing) return NONE;
  if (configMovesWorkTree(dotGit) || hasWorktreeConfigFile(dotGit)) return UNDECIDABLE;
  return repoOf(dir);
}

// A linked worktree reads the common config plus its gitdir's config.worktree; a submodule or any
// unregistered `.git` file is rejected by gitCommonDir and left to git.
function classifyGitFile(dir, dotGit) {
  const common = gitCommonDir(dir);
  if (common === null) return UNDECIDABLE;
  const gitdir = linkedGitDir(dir, dotGit, common);
  if (gitdir === null) return UNDECIDABLE;
  if (configMovesWorkTree(common) || hasWorktreeConfigFile(common) || hasWorktreeConfigFile(gitdir)) {
    return UNDECIDABLE;
  }
  return repoOf(dir);
}

/**
 * @param {string} dir an existing subdirectory
 * @returns {"none"|"undecidable"|{kind:"repo",root:string}} root is in normalizeForCompare form
 */
function probeSubdir(dir) {
  if (discoveryEnvSet()) return UNDECIDABLE;
  const dotGit = path.join(dir, ".git");
  const st = lstatOf(dotGit);
  if (st === "missing") return NONE;
  if (st === "error" || st.isSymbolicLink()) return UNDECIDABLE;
  if (st.isDirectory()) return classifyGitDir(dir, dotGit);
  if (st.isFile()) return classifyGitFile(dir, dotGit);
  return UNDECIDABLE;
}

module.exports = { probeSubdir, DISCOVERY_ENV };
