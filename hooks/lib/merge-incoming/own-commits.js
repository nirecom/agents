"use strict";
// ownCommitPaths(repoDir, { sinceHead, base, main, head }) -> Set of the paths this branch's own commits
// touched, or null when that cannot be told; all four are commit oids.
// Which commits and paths count: docs/architecture/claude-code/review-baseline.md "Merge-incoming paths".
// The reflog file is read directly: git log -g shows no old oid, so a missing entry would go unnoticed.

const fs = require("fs");
const path = require("path");
const { runGit } = require("../merge-state");
const { toWindowsPath } = require("../branch-diff");

const ENTRY_RE = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) [^<>]*<[^<>]*> \d+ [+-]\d+(?:\t(.*))?$/s;
const ZERO_RE = /^0+$/;

// Only the text before a commit subject may decide: a subject can itself end with "Fast-forward" or "(start)".
const MOVE_RES = [
  /^(?:checkout|reset|clone):/,
  /^Branch: renamed/,
  /^(?:rebase|pull)(?: [^()]*)? \((?:start|finish|abort)\)(?::|$)/,
  /^(?:merge|pull)(?: (?:(?!: )[^()])*)?: Fast-forward$/,
];
const COMMIT_RES = [
  /^commit(?: \([^()]*\))?:/,
  /^(?:cherry-pick|revert|am):/,
  /^(?:merge|pull)(?: (?:(?!: )[^()])*)?: Merge made by/,
  /^(?:rebase|pull)(?: [^()]*)? \((?:pick|reword|edit|squash|fixup|continue|merge)\)(?::|$)/,
];

// The entries after the oldest one whose new oid is sinceHead, or null when they are no unbroken line to head.
function entriesSince(repoDir, sinceHead, head) {
  const gp = runGit(repoDir, ["rev-parse", "--git-path", "logs/HEAD"]);
  const rel = gp.stdout.replace(/\r?\n$/, "");
  if (!gp.ok || rel === "") return null;
  let body;
  try {
    body = fs.readFileSync(path.resolve(toWindowsPath(repoDir), toWindowsPath(rel)), "utf8");
  } catch {
    return null;
  }
  const entries = [];
  for (const line of body.replace(/\n$/, "").split("\n")) {
    const m = line.match(ENTRY_RE);
    if (!m) return null;
    entries.push({ from: m[1], to: m[2], message: m[3] || "" });
  }
  const start = entries.findIndex((e) => e.to === sinceHead);
  if (start === -1 || entries[entries.length - 1].to !== head) return null;
  for (let i = start + 1; i < entries.length; i++) {
    if (entries[i].from !== entries[i - 1].to) return null;
  }
  return entries.slice(start + 1);
}

function revList(repoDir, revs) {
  const r = runGit(repoDir, ["rev-list", ...revs]);
  return r.ok ? r.stdout.split(/\r?\n/).filter(Boolean) : null;
}

// The oids the entries made; an entry of an unknown operation counts every commit it brought in.
function madeCommits(repoDir, entries) {
  const made = new Set();
  for (const { from, to, message } of entries) {
    if (MOVE_RES.some((re) => re.test(message))) continue;
    if (COMMIT_RES.some((re) => re.test(message))) {
      made.add(to);
      continue;
    }
    if (from === to) continue;
    if (ZERO_RE.test(to)) return null;
    const brought = revList(repoDir, ZERO_RE.test(from) ? [to] : [`${from}..${to}`]);
    if (!brought) return null;
    for (const oid of brought) made.add(oid);
  }
  return made;
}

function touchedPaths(repoDir, revs, opts) {
  const r = runGit(repoDir, ["log", "--format=", "--no-show-signature", "-c", "--root", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", ...revs], opts);
  return r.ok ? r.stdout.split("\0").filter(Boolean) : null;
}

function ownCommitPaths(repoDir, { sinceHead, base, main, head }) {
  const entries = entriesSince(repoDir, sinceHead, head);
  const made = entries && madeCommits(repoDir, entries);
  if (!made) return null;
  const touched = touchedPaths(repoDir, [`${main}..${head}`]);
  const inRange = touched && revList(repoDir, [`${base}..${head}`]);
  if (!inRange) return null;
  const logged = inRange.filter((oid) => made.has(oid));
  if (logged.length === 0) return new Set(touched);
  const loggedPaths = touchedPaths(repoDir, ["--no-walk", "--stdin"], { input: `${logged.join("\n")}\n` });
  return loggedPaths && new Set(touched.concat(loggedPaths));
}

module.exports = { ownCommitPaths };
