"use strict";
// Tracked global-ignore targets (#3166): a written file whose real path lies in a git work tree (a
// dotfiles checkout) may need a commit there. Step 1 finds the repo with file work only; step 2
// asks git once per repo for the tracked state; a git that cannot answer in time is "undetermined".

const fs = require("fs");
const path = require("path");
const childProcess = require("child_process");

const { withoutGitRepoEnv } = require("../main-worktree");

const LOCATED = new Set(["created", "updated", "appended", "unchanged"]);

function repoOf(file) {
  let real;
  try {
    real = fs.realpathSync(file);
  } catch {
    return null;
  }
  for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) return { root: dir, rel: path.relative(dir, real).split(path.sep).join("/") };
    if (path.dirname(dir) === dir) return null;
  }
}

// locateRepoFiles(files) — sets entry.repo = { root, rel } on each written file that lies in a repo.
function locateRepoFiles(files) {
  for (const f of files || []) {
    if (!f || !LOCATED.has(f.status)) continue;
    const repo = repoOf(f.path);
    if (repo !== null) f.repo = repo;
  }
  return files;
}

// -> Map rel -> "dirty" | "untracked" from a status --porcelain=v2 -z listing.
function parseStatus(stdout) {
  const states = new Map();
  const recs = String(stdout || "").split("\0");
  const fieldsBeforePath = { 1: 8, 2: 9, u: 10 };
  for (let i = 0; i < recs.length; i += 1) {
    const rec = recs[i];
    const kind = rec.charAt(0);
    if (kind === "?" || kind === "!") states.set(rec.slice(2), "untracked");
    else if (fieldsBeforePath[kind] !== undefined) {
      states.set(rec.split(" ").slice(fieldsBeforePath[kind]).join(" "), "dirty");
      if (kind === "2") i += 1;
    }
  }
  return states;
}

function statusOf(root, rels, timeoutMs) {
  if (timeoutMs <= 0) return { error: "no time left for git" };
  const args = ["-C", root, "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching", "--", ...rels];
  const r = withoutGitRepoEnv(() => childProcess.spawnSync("git", args, {
    encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  }), { set: { GIT_LITERAL_PATHSPECS: "1" } });
  if (r.error && r.error.code === "ETIMEDOUT") return { error: "git status timed out" };
  if (r.error || typeof r.status !== "number") return { error: `git status did not run (${(r.error && r.error.code) || r.signal || "no status"})` };
  if (r.status !== 0) return { error: `git status exited ${r.status}` };
  return { states: parseStatus(r.stdout) };
}

// inspectRepoFiles(files, timeoutMs) — sets entry.tracked (dirty | clean | untracked | undetermined)
// and, when undetermined, entry.trackedDetail on each entry locateRepoFiles placed in a repo.
function inspectRepoFiles(files, timeoutMs) {
  const byRoot = new Map();
  for (const f of files || []) {
    if (!f || !f.repo) continue;
    if (!byRoot.has(f.repo.root)) byRoot.set(f.repo.root, []);
    byRoot.get(f.repo.root).push(f);
  }
  const start = Date.now();
  for (const [root, group] of byRoot) {
    const res = statusOf(root, [...new Set(group.map((f) => f.repo.rel))], Math.floor(Number(timeoutMs) || 0) - (Date.now() - start));
    for (const f of group) {
      if (res.error) Object.assign(f, { tracked: "undetermined", trackedDetail: res.error });
      else f.tracked = res.states.get(f.repo.rel) || "clean";
    }
  }
  return files;
}

// trackedNotice(entry) — the notice body (no prefix) for a dirty or undetermined entry, else null.
function trackedNotice(entry) {
  if (!entry || !entry.repo) return null;
  if (entry.tracked === "dirty") {
    return `${entry.repo.rel} in the repo at ${entry.repo.root} differs from HEAD (agents-managed block of the global ignore); commit it in that repo`;
  }
  if (entry.tracked === "undetermined") {
    return `${entry.path} lies in the repo at ${entry.repo.root}; it may need a commit there (tracked state not confirmed: ${entry.trackedDetail})`;
  }
  return null;
}

module.exports = { locateRepoFiles, inspectRepoFiles, trackedNotice, parseStatus };
