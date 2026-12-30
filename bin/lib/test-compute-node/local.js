"use strict";
// bin/lib/test-compute-node/local.js — the local test compute node (#2488): runs on this host.
// runSuite hands tests/run-all.sh to the caller's launch and returns its value untouched; the caller keeps
// its own spawn invariants. runFile runs local-run-file.sh (one run-tests baseline re-run) and returns its exit code.
// The script starts in request.cwd with request.env over request.baseEnv (optional, default process.env); that base
// env's AGENTS_BASH_PATH picks the bash, else "bash" on PATH.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { bashPath } = require("../bash-path");

const NAME = "local";
const RUN_ALL_REL = "tests/run-all.sh";
const RUN_FILE_SCRIPT = path.join(__dirname, "local-run-file.sh").replace(/\\/g, "/");

function runSuite(request, launch) {
  return launch({
    script: RUN_ALL_REL,
    cwd: request.cwd,
    args: request.args,
    env: request.env,
    timeoutMs: request.timeoutMs,
  });
}

function runFile(request) {
  const args = [RUN_FILE_SCRIPT, request.wt, request.rel, String(request.timeout), request.logdir, String(request.seq)];
  const baseEnv = request.baseEnv || process.env;
  const res = spawnSync(bashPath(baseEnv), args, {
    cwd: request.cwd,
    env: Object.assign({}, baseEnv, request.env),
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  if (res.error) throw res.error;
  return typeof res.status === "number" ? res.status : 2;
}

module.exports = { NAME, RUN_ALL_REL, runSuite, runFile };
