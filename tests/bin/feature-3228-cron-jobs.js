"use strict";
// Tests: bin/cron-jobs, bin/nightly-jobs, bin/lib/cron-jobs/cli.js, bin/lib/cron-jobs/run.js, bin/lib/cron-jobs/jobs.json, bin/lib/cron-jobs/agenda.js, bin/lib/cron-jobs/job-list.js, bin/lib/cron-jobs/job-process.js
// Tags: TL2, scope:issue-specific, cron-jobs, issue-3228, issue-3383, scheduler, job-log, install-marker, child-env-path, runner, schedule-slot, attempt, lock, env
// #3228 S6, renamed and re-specified by #3383: `cron-jobs run --timer <name>` runs the due jobs of jobs.json, runs the
// rest after a failure, writes one start and one end row per job to resolveLogDir()/cron-jobs.jsonl, and exits 1 when
// any job or log append failed. No case reaches a real scheduler, origin or HOME (./feature-3228-cron-jobs/).
// TL3 gap: the OS scheduler starting the runner on time, also after sleep, and the real jobs under the env they get.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
// First, so that no module of the repo loads before HOME and the state dirs point into the temp tree.
const { F } = require("./feature-3228-cron-jobs/runner-world");
const { TMP, R, cleanup, reset } = require("./feature-3228-cron-jobs/job-world");
const jobs = require("./feature-3228-cron-jobs/job-cases");
const list = require("./feature-3228-cron-jobs/list-cases");
const slots = require("./feature-3228-cron-jobs/slot-cases");
const outcomes = require("./feature-3228-cron-jobs/outcome-cases");
const cli = require("./feature-3228-cron-jobs/cli-cases");

after(() => { restore(); cleanup(); });
beforeEach(reset);

caseBegin("runs-in-order-and-continues", "bin/lib/cron-jobs/run.js");
jobs.orderCases();
caseEnd();

caseBegin("job-log-rows", "bin/lib/cron-jobs/run.js");
jobs.logRowCases();
caseEnd();

caseBegin("job-stdout-tail", "bin/lib/cron-jobs/run.js");
jobs.stdoutCases();
caseEnd();

caseBegin("child-env-path", "bin/lib/cron-jobs/run.js");
jobs.childPathCases();
caseEnd();

caseBegin("real-job-list", "bin/lib/cron-jobs/jobs.json");
list.shippedListCases();
caseEnd();

caseBegin("one launch runs every due job once", "bin/lib/cron-jobs/run.js");
slots.launchCases();
caseEnd();

caseBegin("a slot that arrives while the runner works", "bin/lib/cron-jobs/run.js");
slots.arrivingSlotCases();
caseEnd();

caseBegin("a second runner leaves at once", "bin/lib/cron-jobs/run.js");
slots.secondRunnerCases();
caseEnd();

caseBegin("attempts are counted across launches", "bin/lib/cron-jobs/run.js");
slots.attemptCases();
caseEnd();

caseBegin("the times come from the timer that started the runner", "bin/lib/cron-jobs/run.js");
slots.timesCases();
caseEnd();

caseBegin("decisions other than run", "bin/lib/cron-jobs/run.js");
outcomes.decisionCases();
caseEnd();

caseBegin("locks and limits around the runner", "bin/lib/cron-jobs/run.js");
outcomes.limitCases();
caseEnd();

caseBegin("failed jobs", "bin/lib/cron-jobs/run.js");
outcomes.failureCases();
caseEnd();

caseBegin("what one start carries over and what it gives up", "bin/lib/cron-jobs/agenda.js");
slots.carriedSlotCases();
slots.unloggedCases();
caseEnd();

caseBegin("a job list or a KPI set that cannot be used", "bin/lib/cron-jobs/job-list.js");
outcomes.jobListCases();
list.brokenKpiSetCases();
caseEnd();

caseBegin("how a job process starts and what it leaves", "bin/lib/cron-jobs/job-process.js");
jobs.jobProcessCases();
caseEnd();

caseBegin("the environment of a job","bin/lib/cron-jobs/run.js");
outcomes.jobEnvCases();
caseEnd();

caseBegin("arguments and exit codes of the CLI", "bin/lib/cron-jobs/cli.js");
cli.argumentCases();
caseEnd();

caseBegin("retired-marker-flags", "bin/lib/cron-jobs/cli.js");
cli.retiredFlagCases();
caseEnd();

// entry(bin, args, code) -> {status, argv, stderr}: a copy of the entry in a tree whose cli.js is a fake main that
// records its argv and answers code, so neither entry ever reaches the real runner.
function entry(bin, args, code = 0) {
  const tree = path.join(TMP, `entry-${path.basename(bin)}`);
  const seen = path.join(tree, "argv.json");
  fs.rmSync(tree, { recursive: true, force: true });
  fs.mkdirSync(path.join(tree, "bin", "lib", "cron-jobs"), { recursive: true });
  fs.cpSync(path.join(F.ROOT, "hooks", "lib"), path.join(tree, "hooks", "lib"), { recursive: true });
  fs.copyFileSync(path.join(F.ROOT, bin), path.join(tree, bin));
  fs.writeFileSync(path.join(tree, "bin", "lib", "cron-jobs", "cli.js"), `exports.main = async (argv) => {\n`
    + `  require("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify(argv));\n  return ${code};\n};\n`);
  const r = spawnSync(process.execPath, [path.join(tree, bin), ...args], { cwd: TMP, env: R.env(), encoding: "utf8", timeout: 60000 });
  const argv = fs.existsSync(seen) ? JSON.parse(fs.readFileSync(seen, "utf8")) : null;
  return { status: r.status, argv, stderr: String(r.stderr).slice(0, 400) };
}

caseBegin("former-entry-forwards-to-the-runner", "bin/nightly-jobs");
test("3383: a timer registered as `bin/nightly-jobs --bash <p>` runs `run --timer nightly-jobs --bash <p>`", () => {
  const r = entry("bin/nightly-jobs", ["--bash", "/opt/bash"]);
  assert.deepStrictEqual(r.argv, ["run", "--timer", "nightly-jobs", "--bash", "/opt/bash"], r.stderr);
  assert.strictEqual(r.status, 0, r.stderr);
});
test("3383: `bin/nightly-jobs` without --bash runs `run --timer nightly-jobs`", () => {
  assert.deepStrictEqual(entry("bin/nightly-jobs", []).argv, ["run", "--timer", "nightly-jobs"]);
});
test("3383: `bin/nightly-jobs` exits with the runner's exit code", () => {
  const r = entry("bin/nightly-jobs", [], 1);
  assert.ok(r.argv, `the runner was not reached: ${r.stderr}`);
  assert.strictEqual(r.status, 1);
});
caseEnd();

caseBegin("entry-passes-argv-and-exit-code", "bin/cron-jobs");
test("3383: `bin/cron-jobs` hands its argv to main as it is and exits with main's code", () => {
  const r = entry("bin/cron-jobs", ["reconcile", "--from", "installer"], 3);
  assert.deepStrictEqual([r.argv, r.status], [["reconcile", "--from", "installer"], 3], r.stderr);
});
caseEnd();
