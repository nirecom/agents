"use strict";
// Fixture (no case markers) of the tests that run the cron jobs runner: feature-3228-cron-jobs.js,
// feature-2488-cron-jobs-bash.js and feature-2488-audit-test-debt-bash-path.js. The real `bin/cron-jobs run` is never
// spawned, because without deps it reads the real scheduler and can push to the real origin; ./driver.js does it.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const DRIVER = path.join(__dirname, "driver.js");
const TIMER = ["--timer", "cron-jobs"];
// 10:00 local: past the 3:00 slot of a daily job and far from 15:00, so the runner neither skips nor waits.
const at = (day) => new Date(2026, 11, day, 10, 0, 0).toISOString();

// jobRow(name, file, args) -> one jobs.json row. Assumed: `command` is [<bin>, ...args], run as `node <bin> <args...>`
// like the former bin + args, a relative bin resolving against the runner's checkout root.
const jobRow = (name, file, args = []) => ({ name, command: [file, ...args], cadence: "daily", key: "RUN_QCD_KPI" });

// makeRunner(tmp) -> {env, run, calls}: everything a child writes stays under tmp.
function makeRunner(tmp) {
  const dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
  const home = dir("runner-home");
  const cfg = dir("runner-cfg");
  const repoDir = dir("runner-repo");
  gitInit(repoDir);
  const callsFile = path.join(tmp, "runner-calls.jsonl");
  let seq = 0;

  // env(extra) -> the child env; no session id, no bash knob and no run id of an outer cron jobs run reaches it.
  function env(extra) {
    const e = Object.assign({}, process.env, {
      AGENTS_STATE_DIR: path.join(tmp, "agents-state"), HOME: home, USERPROFILE: home, AGENTS_MAIN_ROOT: cfg,
      CLAUDE_PROJECT_DIR: repoDir, WORKFLOW_STATE_DIR: path.join(tmp, "wf"), WORKFLOW_PLANS_DIR: path.join(tmp, "plans"),
      CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_TRANSCRIPT_BASE_DIR: path.join(home, "transcripts"),
    });
    for (const k of Object.keys(e)) if (/^(AGENTS_BASH_PATH|CRON_JOBS_.*|RUN_QCD_KPI|RUN_AUDIT_TEST_DEBT|CLAUDE_CODE_SESSION_ID)$/i.test(k)) delete e[k];
    return Object.assign(e, extra);
  }

  // run(argv, {jobs, root, day, env, failEnd, timeout}) -> the spawnSync result of main(argv, fakes). jobs: jobs.json
  // rows, null for the checkout's own list. A module that does not load fails the case here.
  function run(argv, o = {}) {
    seq += 1;
    const spec = { root: o.root || ROOT, argv, repoDir, now: at(o.day || 5), failEnd: !!o.failEnd, calls: callsFile };
    if (o.jobs) {
      spec.jobsPath = path.join(tmp, `runner-jobs-${seq}.json`);
      fs.writeFileSync(spec.jobsPath, JSON.stringify(o.jobs));
    }
    const specFile = path.join(tmp, `runner-spec-${seq}.json`);
    fs.writeFileSync(specFile, JSON.stringify(spec));
    fs.writeFileSync(callsFile, "");
    const r = spawnSync(process.execPath, [DRIVER, specFile], { cwd: repoDir, env: o.env || env(), encoding: "utf8", timeout: o.timeout || 60000 });
    assert.strictEqual(r.error, undefined, `the runner did not finish: ${r.error}`);
    assert.notStrictEqual(r.status, 70, `the runner did not load or threw: ${String(r.stderr).slice(-600)}`);
    return r;
  }
  // calls() -> the names of the fakes the last run called.
  const calls = () => fs.readFileSync(callsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).name);
  return { env, run, calls };
}

// endRows(file) -> the end rows of a job log, [] when there is no log.
function endRows(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === "end");
}

module.exports = { ROOT, TIMER, jobRow, makeRunner, endRows };
