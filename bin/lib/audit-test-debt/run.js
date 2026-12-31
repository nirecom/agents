"use strict";
// bin/lib/audit-test-debt/run.js — the test debt audit's test runs, all through the test abstract node
// (#2488): the plan listing (run-all --print-plan --all), the suite in batches under the run deadline
// (each run-all as the maintenance class, this node's own duration ledger), then each FAIL file once
// more through runFile, so a failure is pinned only when it reproduces.
const fs = require("node:fs");
const path = require("node:path");
const { splitBatches, mayStartBatch, BATCH_FILES, RUN_DEADLINE_MS } = require("./batch");

const DEFAULT_FILE_TIMEOUT = 900;
// The watchdog over the whole run: past RUN_DEADLINE_MS, so a batch's own --deadline normally ends it first.
const WATCHDOG_MS = 23 * 60 * 60 * 1000;
// run-all exits: 0/1/77 a finished batch, 3 its --deadline; 2 (usage) and 4 (no lanes) fail the whole run.
const COMPLETED_EXITS = new Set([0, 1, 77]);
const DEADLINE_EXIT = 3;

const exitOf = (v) => (typeof v === "number" ? v : v && typeof v.status === "number" ? v.status : null);

function suiteEnv(durations, fileTimeout) {
  return { RUN_ALL_TIMEOUT_SECONDS: String(fileTimeout || DEFAULT_FILE_TIMEOUT), RUN_ALL_DUR_DIR: durations,
    TEST_LANES_CLASS: "maintenance" };
}

// runSuiteFor({checkoutDir, durations, fileTimeout, node, launch, args?, timeoutMs?}) — launch's value, untouched.
function runSuiteFor({ checkoutDir, durations, fileTimeout, node, launch, args = ["--all"], timeoutMs = WATCHDOG_MS }) {
  return node.runSuite({ cwd: checkoutDir, args, env: suiteEnv(durations, fileTimeout), timeoutMs }, launch);
}

// runSuiteBatches({checkoutDir, durations, fileTimeout, node, launch, paths, now}) -> {completed:[{status,
// stdout, paths}], notRun:[path], aborted: <exit>|null}. A batch exiting 0/1/77 is completed; one exiting 3
// or killed by the watchdog, and every batch not started before the deadline, is not run; 2/4 (or any
// other exit) aborts the run and starts no further batch.
function runSuiteBatches({ checkoutDir, durations, fileTimeout, node, launch, paths, now = Date.now }) {
  const start = now();
  const out = { completed: [], notRun: [], aborted: null };
  let longest;
  const batches = splitBatches(paths, BATCH_FILES);
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const elapsed = now() - start;
    const secs = Math.floor((RUN_DEADLINE_MS - elapsed) / 1000);
    if (!mayStartBatch(elapsed, longest) || secs < 1) {
      out.notRun.push(...batches.slice(i).flat());
      break;
    }
    const res = runSuiteFor({ checkoutDir, durations, fileTimeout, node, launch,
      args: ["--deadline", String(secs)].concat(batch), timeoutMs: WATCHDOG_MS - elapsed });
    const took = now() - start - elapsed;
    if (longest === undefined || took > longest) longest = took;
    const status = res && !res.error ? exitOf(res) : null;
    if (status !== null && COMPLETED_EXITS.has(status)) {
      out.completed.push({ status, stdout: String(res.stdout || ""), paths: batch });
    } else if (status === null || status === DEADLINE_EXIT) {
      out.notRun.push(...batch);
    } else {
      out.aborted = status;
      break;
    }
  }
  return out;
}

// rerunFailed({checkoutDir, failing, node, logdir, timeout, baseEnv, until?, now?}) -> {[rel]: {exit, resDir}}. exit
// is null when the test never launched (<logdir>/<seq>.nolaunch). A file whose re-run would start at or
// after `until` (epoch ms) is left out, so the caller reports it as not re-run. baseEnv is the env the suite was
// started with: the re-run must differ from the suite in nothing, or a stable test looks flaky.
function rerunFailed({ checkoutDir, failing, node, logdir, timeout, baseEnv, until = Infinity, now = Date.now }) {
  const out = {};
  const secs = timeout || DEFAULT_FILE_TIMEOUT;
  failing.forEach((rel, i) => {
    if (now() + secs * 1000 > until) return;
    const seq = i + 1;
    let exit;
    try {
      exit = exitOf(node.runFile({ wt: checkoutDir, rel, timeout: secs, logdir, seq, cwd: checkoutDir, baseEnv }));
    } catch {
      exit = null;
    }
    if (fs.existsSync(path.join(logdir, `${seq}.nolaunch`))) exit = null;
    out[rel] = { exit, resDir: path.join(logdir, `${seq}.res`) };
  });
  return out;
}

module.exports = { runSuiteFor, runSuiteBatches, rerunFailed, DEFAULT_FILE_TIMEOUT, WATCHDOG_MS };
