"use strict";
// mainWorktreeOfByFs (#3166): the main worktree of the repository holding <dir>, read from the
// file system alone (no git spawn), accepted by the same rule as the git-based mainWorktreeOf.
// Every layout it cannot read unaided answers null so the caller can fall back to git.

const fs = require("fs");
const path = require("path");

const { normalizeCwd } = require("../path-normalize");
const { acceptMainWorktree } = require("../main-worktree");

const DISCOVERY_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM"];

const toNative = (p) => normalizeCwd(p) || p;

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_e) {
    return false;
  }
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
}

function commonOfGitlink(dotGitFile) {
  let text;
  try {
    text = fs.readFileSync(dotGitFile, "utf8");
  } catch (_e) {
    return null;
  }
  const m = /^gitdir: (.+?)\s*$/.exec(text.split(/\r?\n/)[0]);
  if (m === null) return null;
  const admin = path.resolve(path.dirname(dotGitFile), toNative(m[1]));
  if (!isDir(admin)) return null;
  let common;
  try {
    common = fs.readFileSync(path.join(admin, "commondir"), "utf8").trim();
  } catch (e) {
    return e && e.code === "ENOENT" ? admin : null;
  }
  return common === "" ? null : path.resolve(admin, toNative(common));
}

// commonDirByFs(dir) -> the git common dir of the checkout holding <dir> (a linked worktree's `.git` file
// followed through gitdir: and commondir), not realpath-ed; null for any layout it cannot read unaided.
function commonDirByFs(dir) {
  if (DISCOVERY_ENV.some((name) => typeof process.env[name] === "string" && process.env[name] !== "")) return null;
  if (typeof dir !== "string" || dir.trim() === "") return null;
  const abs = path.normalize(toNative(dir.trim()));
  if (!path.isAbsolute(abs) || !isDir(abs)) return null;
  for (let cur = abs; ; cur = path.dirname(cur)) {
    if (fs.existsSync(path.join(cur, "HEAD")) && isDir(path.join(cur, "objects"))) return null;
    const dotGit = path.join(cur, ".git");
    let st = null;
    try {
      st = fs.lstatSync(dotGit);
    } catch (_e) {
      st = null;
    }
    if (st !== null) {
      if (st.isDirectory()) return dotGit;
      return st.isFile() ? commonOfGitlink(dotGit) : null;
    }
    if (path.dirname(cur) === cur) return null;
  }
}

// checkoutAbsentByFs(dir) -> true only when <dir> is surely outside git: no discovery env, an existing absolute
// dir, and no `.git` (dir or file) nor bare marker (HEAD + objects) in it or any parent (#3283); false otherwise.
function checkoutAbsentByFs(dir) {
  try {
    if (DISCOVERY_ENV.some((name) => typeof process.env[name] === "string" && process.env[name] !== "")) return false;
    if (typeof dir !== "string" || dir.trim() === "") return false;
    const abs = path.normalize(toNative(dir.trim()));
    if (!path.isAbsolute(abs) || !isDir(abs)) return false;
    for (let cur = abs; ; cur = path.dirname(cur)) {
      if (fs.existsSync(path.join(cur, "HEAD")) && isDir(path.join(cur, "objects"))) return false;
      if (lstatOrNull(path.join(cur, ".git")) !== null) return false;
      if (path.dirname(cur) === cur) return true;
    }
  } catch (_e) {
    return false;
  }
}

function mainWorktreeOfByFs(dir) {
  const common = commonDirByFs(dir);
  return common === null ? null : acceptMainWorktree(common);
}

module.exports = { mainWorktreeOfByFs, commonDirByFs, checkoutAbsentByFs };
