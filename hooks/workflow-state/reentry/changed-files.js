"use strict";
// hooks/workflow-state/reentry/changed-files.js — the files changed since a review's commit (#3267 S10).
// changedSince(repo, head) -> string[] (sorted, unique) | null: committed and uncommitted changes against
// head (`git diff --name-only <head>`) plus untracked files (`git ls-files --others --exclude-standard`).
// Untracked files that already existed at the review are listed too (an accepted over-report).
// null when the repo or head cannot be read.

const { spawnSync } = require("child_process");
const { normalizeCwd } = require("../../lib/path-normalize");

const HEAD_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function git(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 5000, windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return String(r.stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function changedSince(repo, head) {
  if (typeof repo !== "string" || repo === "" || typeof head !== "string" || !HEAD_RE.test(head)) return null;
  const dir = normalizeCwd(repo);
  const diff = git(dir, ["diff", "--name-only", head]);
  if (diff === null) return null;
  const others = git(dir, ["ls-files", "--others", "--exclude-standard"]);
  if (others === null) return null;
  return [...new Set([...diff, ...others])].sort();
}

module.exports = { changedSince };
