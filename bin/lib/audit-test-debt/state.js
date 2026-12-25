"use strict";
// bin/lib/audit-test-debt/state.js — where the test debt audit keeps one test compute node's local
// state (#2488): <cacheDir>/test-debt-audit/<node>/{last-ok.tsv, last-run, durations, lock, checkout, logs,
// observed.tsv, not-run.txt, last-marker, flaky-streak.tsv}.
// cacheDir is RUN_ALL_CACHE_DIR (default $HOME/.claude/run-all, as bin/lib/run-all-parallelism.sh).
const os = require("node:os");
const path = require("node:path");

const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function defaultCacheDir(env = process.env) {
  if (env.RUN_ALL_CACHE_DIR) return env.RUN_ALL_CACHE_DIR;
  return path.join(env.HOME || os.homedir() || ".", ".claude", "run-all");
}

// statePaths({cacheDir, node}) — the node's state paths; a node name that is empty, holds a path
// separator or is a dot segment throws, so the state never lands outside test-debt-audit/.
function statePaths({ cacheDir, node }) {
  if (typeof node !== "string" || !NODE_RE.test(node) || node === "." || node === "..") {
    throw new Error(`audit-test-debt: invalid test compute node name '${node}'`);
  }
  if (typeof cacheDir !== "string" || cacheDir === "") throw new Error("audit-test-debt: no cache dir");
  const root = path.join(path.resolve(cacheDir), "test-debt-audit", node);
  return {
    root,
    lastOk: path.join(root, "last-ok.tsv"),
    lastRun: path.join(root, "last-run"),
    durations: path.join(root, "durations"),
    lock: path.join(root, "lock"),
    checkout: path.join(root, "checkout"),
    logs: path.join(root, "logs"),
    observed: path.join(root, "observed.tsv"),
    notRun: path.join(root, "not-run.txt"),
    lastMarker: path.join(root, "last-marker"),
    flakyStreak: path.join(root, "flaky-streak.tsv"),
  };
}

module.exports = { statePaths, defaultCacheDir };
