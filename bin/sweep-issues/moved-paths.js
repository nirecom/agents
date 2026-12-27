#!/usr/bin/env node
"use strict";
// The one place that decides whether a path named in an issue still exists, moved or is gone (#2708).
// CLI: moved-paths.js --repo-root ABS --issues FILE; FILE is a JSON array of issues with title and
// body, stdout is the TSV of moves-tsv.js. Exit 0 (also with an incomplete history), 2 on bad input.
// `gone` and `never-existed` need the complete history; without it the answer is `unknown`.

const fs = require("node:fs");
const path = require("node:path");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { extractPaths, uniquePaths } = require("./scan-stale-paths");
const { formatMoves, parseMoves } = require("./moves-tsv");
const { withDefaults } = require("./sweep-io");

// The whole history of this repository (2356 commits) takes 2-3 s.
const GIT_LOG_TIMEOUT_MS = 120000;
const COMMIT_MARK = "\x01";

// -M and -l0 on the command line beat diff.renames and diff.renameLimit of the user's config;
// --topo-order lists no parent before its child, which following a chain of renames relies on.
const GIT_LOG_ARGS = ["log", "--topo-order", "-M", "-l0", "--diff-filter=ADR", "--name-status", "-z", "--format=%x01%H"];

const split = (stdout) => stdout.split("\0").filter((cell) => cell !== "");

// -> {known: every path of the log, departures: Map<path, [{at, to}]>}; `at` grows with time and
// `to` is null for a deletion.
function parseLog(stdout) {
  const known = new Set();
  const departures = new Map();
  const cells = split(stdout);
  let at = 0;
  const leave = (from, to) => departures.set(from, [{ at, to }, ...(departures.get(from) || [])]);
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i].startsWith(COMMIT_MARK)) {
      at -= 1;
      continue;
    }
    const status = cells[i].trim();
    const from = cells[(i += 1)];
    known.add(from);
    if (status === "D") leave(from, null);
    if (status.startsWith("R")) {
      const to = cells[(i += 1)];
      known.add(to);
      leave(from, to);
    }
  }
  return { known, departures };
}

function incompleteReason(log, shallow) {
  if (log.error && log.error.code === "ETIMEDOUT") return "git-log-timeout";
  if (log.status !== 0) return "git-log-failed";
  if (shallow) return "shallow";
  return /rename detection was skipped/.test(log.stderr) ? "rename-detection-skipped" : "";
}

// loadHistory({repoRoot}, io) -> {complete, reason, head, ...}; head is null outside a git checkout.
function loadHistory({ repoRoot }, io) {
  const { run } = withDefaults(io);
  const root = toWindowsPath(repoRoot);
  const git = (args, opts) => run("git", ["-C", root, ...args], opts);
  const history = { complete: false, reason: "git-log-failed", head: null, root, known: new Set(), departures: new Map(), tracked: new Map() };

  const revs = git(["rev-parse", "--is-shallow-repository", "HEAD"]);
  if (revs.status !== 0) return history;
  const [shallow, head] = revs.stdout.trim().split(/\r?\n/);
  history.head = head;

  const files = git(["ls-files", "-z"]);
  if (files.status !== 0) return history;
  for (const file of split(files.stdout)) {
    const name = path.posix.basename(file);
    if (!history.tracked.has(name)) history.tracked.set(name, new Set());
    history.tracked.get(name).add(file);
  }

  // LANGUAGE: incompleteReason reads git's warning in English.
  const log = git(GIT_LOG_ARGS, { timeoutMs: GIT_LOG_TIMEOUT_MS, env: { LANGUAGE: "en" } });
  history.reason = incompleteReason(log, shallow === "true");
  history.complete = history.reason === "";
  if (log.status === 0) Object.assign(history, parseLog(log.stdout));
  return history;
}

function isOnDisk(file, { root }) {
  const inside = path.relative(root, path.resolve(root, file));
  return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside) && fs.existsSync(path.join(root, inside));
}

const sameName = (file, { tracked }) => tracked.get(path.posix.basename(file)) || new Set();
const isTracked = (file, history) => sameName(file, history).has(file);

// The last path of the chain that starts with this rename. Only later renames continue it, so a
// file renamed back and forth ends too.
function follow({ at, to }, { departures }) {
  const next = (departures.get(to) || []).find((d) => d.at > at);
  return next && next.to !== null ? follow(next, { departures }) : to;
}

// The tracked files that share the most trailing path elements with `file`, the file name at least.
function longestSuffixMatches(file, history) {
  const wanted = file.split("/").reverse();
  const scored = [...sameName(file, history)].map((other) => {
    const parts = other.split("/").reverse();
    const differs = wanted.findIndex((part, i) => part !== parts[i]);
    return { other, shared: differs === -1 ? wanted.length : differs };
  });
  const most = Math.max(...scored.map((s) => s.shared));
  return scored.filter((s) => s.shared === most).map((s) => s.other);
}

// classifyPath(path, history) -> {path, state, target, reason}. A path or target that is tracked but
// not on disk (a sparse checkout) is `unknown`: the checkout cannot show what became of it.
function classifyPath(file, history) {
  const as = (state, target = null, reason = "") => ({ path: file, state, target, reason });
  const notOnDisk = () => as("unknown", null, "not-on-disk");
  const pick = (targets) => {
    if (!targets.every((target) => isOnDisk(target, history))) return notOnDisk();
    return targets.length === 1 ? as("moved", targets[0]) : as("ambiguous", null, "multiple-targets");
  };
  if (isOnDisk(file, history)) return as("exists");
  if (isTracked(file, history)) return notOnDisk();

  const renames = (history.departures.get(file) || []).filter((d) => d.to !== null);
  const ends = [...new Set(renames.map((d) => follow(d, history)))];
  const targets = ends.filter((end) => isTracked(end, history));
  if (targets.length > 0) return pick(targets);

  if (!history.complete) return as("unknown", null, history.reason);
  if (!history.known.has(file)) return as("never-existed");
  const lastPaths = ends.length > 0 ? ends : [file];
  const matches = [...new Set(lastPaths.flatMap((last) => longestSuffixMatches(last, history)))];
  return matches.length > 0 ? pick(matches) : as("gone");
}

// classifyPaths(paths, history) -> Map<path, classifyPath result>, in first-seen order
const classifyPaths = (paths, history) => new Map(paths.map((p) => [p, classifyPath(p, history)]));

class UsageError extends Error {}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--repo-root", "--issues"].includes(argv[i])) throw new UsageError(`unknown argument: ${argv[i]}`);
    if (!argv[i + 1]) throw new UsageError(`${argv[i]} requires an argument`);
    opts[argv[i]] = argv[i + 1];
  }
  if (!opts["--repo-root"] || !opts["--issues"]) throw new UsageError("usage: moved-paths.js --repo-root ABS --issues FILE");
  return { repoRoot: opts["--repo-root"], issuesFile: opts["--issues"] };
}

function readIssues(file) {
  let issues;
  try {
    issues = JSON.parse(fs.readFileSync(toWindowsPath(file), "utf8"));
  } catch (err) {
    throw new UsageError(`cannot read --issues ${file}: ${err.message}`);
  }
  if (!Array.isArray(issues)) throw new UsageError(`--issues ${file} is not a JSON array`);
  return issues.filter((issue) => issue !== null && typeof issue === "object");
}

function main() {
  try {
    const { repoRoot, issuesFile } = parseArgs(process.argv.slice(2));
    const issues = readIssues(issuesFile);
    const history = loadHistory({ repoRoot });
    if (history.head === null) throw new UsageError(`--repo-root ${repoRoot} is not a git checkout with a commit`);
    if (!history.complete) {
      const hint = history.reason === "shallow" ? "; run `git fetch --unshallow` to complete it" : "";
      process.stderr.write(`WARNING: moved-paths: history incomplete (${history.reason})${hint}\n`);
    }
    process.stdout.write(formatMoves(classifyPaths(uniquePaths(issues.flatMap(extractPaths)), history), history));
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`ERROR: moved-paths: ${err.message}\n`);
    process.exitCode = 2;
  }
}

module.exports = { loadHistory, classifyPath, classifyPaths, formatMoves, parseMoves };

if (require.main === module) main();
