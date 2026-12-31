"use strict";
// The checked-out branch and the origin URL of a checkout, read from the file system alone (#3380, no git spawn).
// Every layout these cannot read unaided answers null, never a guess.

const fs = require("fs");
const path = require("path");

const { normalizeCwd } = require("../path-normalize");
const { commonDirByFs } = require("./fs-discovery");

const toNative = (p) => normalizeCwd(p) || p;

// adminDirOf(dir) -> the git dir of the checkout holding <dir>: `.git` itself, or the dir its gitdir: line names.
// The caller has already had commonDirByFs accept the layout.
function adminDirOf(dir) {
  for (let cur = path.normalize(toNative(dir.trim())); ; cur = path.dirname(cur)) {
    const dotGit = path.join(cur, ".git");
    if (fs.existsSync(dotGit)) {
      if (fs.lstatSync(dotGit).isDirectory()) return dotGit;
      const m = /^gitdir: (.+?)\s*$/.exec(fs.readFileSync(dotGit, "utf8").split(/\r?\n/)[0]);
      return m === null ? null : path.resolve(cur, toNative(m[1]));
    }
    if (path.dirname(cur) === cur) return null;
  }
}

// refExists(common, ref) -> whether <ref> is stored, loose or packed. A branch before its first commit is not.
function refExists(common, ref) {
  if (fs.existsSync(path.join(common, ref))) return true;
  const packed = path.join(common, "packed-refs");
  return fs.existsSync(packed) && fs.readFileSync(packed, "utf8").split(/\r?\n/).some((l) => l.endsWith(` ${ref}`));
}

// branchByFs(dir) -> the branch name, or null wherever `git rev-parse --abbrev-ref HEAD` names none (detached HEAD,
// a branch without a commit, not a checkout) and for a reftable repo, whose HEAD file is a stub.
function branchByFs(dir) {
  try {
    const common = commonDirByFs(dir);
    if (common === null) return null;
    const admin = adminDirOf(dir);
    if (admin === null) return null;
    const m = /^ref: refs\/heads\/(.+?)\s*$/.exec(fs.readFileSync(path.join(admin, "HEAD"), "utf8"));
    return m !== null && refExists(common, `refs/heads/${m[1]}`) ? m[1] : null;
  } catch (_e) {
    return null;
  }
}

// unquote(raw) -> a config value without its quotes and trailing comment; null when it uses a backslash escape.
function unquote(raw) {
  if (raw.includes("\\")) return null;
  let out = "";
  let quoted = false;
  for (const ch of raw) {
    if (ch === "\"") quoted = !quoted;
    else if (!quoted && (ch === "#" || ch === ";")) break;
    else out += ch;
  }
  return out.trim();
}

// originUrlByFs(dir) -> the url of remote "origin" in the repo's own config, or null; a config that includes other
// files is unreadable here, since the url could come from one of them.
function originUrlByFs(dir) {
  try {
    const common = commonDirByFs(dir);
    if (common === null) return null;
    const lines = fs.readFileSync(path.join(common, "config"), "utf8").split(/\r?\n/);
    if (lines.some((l) => /^\s*\[\s*include(if)?[\s\]]/i.test(l))) return null;
    let inOrigin = false;
    for (const line of lines) {
      if (/^\s*\[/.test(line)) {
        inOrigin = /^\s*\[\s*remote\s+"origin"\s*\]/i.test(line);
        continue;
      }
      const m = inOrigin ? /^\s*url\s*=\s*(.*?)\s*$/i.exec(line) : null;
      if (m !== null) return unquote(m[1]) || null;
    }
    return null;
  } catch (_e) {
    return null;
  }
}

module.exports = { branchByFs, originUrlByFs };
