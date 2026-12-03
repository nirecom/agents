"use strict";
// bin/lib/audit-test-debt/run.js — the test debt audit's two kinds of test run, both through the test
// abstract node (#2488): the whole suite once (run-all --all, this node's own duration ledger), then
// each FAIL file once more through runFile, so a failure is pinned only when it reproduces.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_FILE_TIMEOUT = 900;
// The whole-suite watchdog: generous, as run-all's own per-file timeout is what normally ends a test.
const SUITE_TIMEOUT_MS = 6 * 60 * 60 * 1000;

const exitOf = (v) => (typeof v === "number" ? v : v && typeof v.status === "number" ? v.status : null);

// runSuiteFor({checkoutDir, durations, fileTimeout, node, launch}) — launch's value, untouched.
function runSuiteFor({ checkoutDir, durations, fileTimeout, node, launch }) {
  const env = { RUN_ALL_TIMEOUT_SECONDS: String(fileTimeout || DEFAULT_FILE_TIMEOUT), RUN_ALL_DUR_DIR: durations };
  return node.runSuite({ cwd: checkoutDir, args: ["--all"], env, timeoutMs: SUITE_TIMEOUT_MS }, launch);
}

// rerunFailed({checkoutDir, failing, node, logdir, timeout}) -> {[rel]: {exit, resDir}}. exit is null
// when the test never launched (<logdir>/<seq>.nolaunch).
function rerunFailed({ checkoutDir, failing, node, logdir, timeout }) {
  const out = {};
  failing.forEach((rel, i) => {
    const seq = i + 1;
    let exit;
    try {
      exit = exitOf(node.runFile({ wt: checkoutDir, rel, timeout: timeout || DEFAULT_FILE_TIMEOUT, logdir, seq, cwd: checkoutDir }));
    } catch {
      exit = null;
    }
    if (fs.existsSync(path.join(logdir, `${seq}.nolaunch`))) exit = null;
    out[rel] = { exit, resDir: path.join(logdir, `${seq}.res`) };
  });
  return out;
}

module.exports = { runSuiteFor, rerunFailed, DEFAULT_FILE_TIMEOUT };
