"use strict";
// Tests: bin/nightly-jobs, bin/lib/nightly-jobs/run.js, bin/lib/nightly-jobs/jobs.json
// Tags: TL1, scope:issue-specific, nightly-jobs, issue-3228, scheduler, job-log
// #3228 S6 (detail plan): bin/nightly-jobs spawns `node <bin>` for each job of jobs.json in order, runs the
// rest after a failure, appends one row per job to resolveLogDir()/nightly-jobs.jsonl, exits 1 when any job or
// log append failed.
// Assumed seam: `--jobs <path>` replaces jobs.json; a job is {name, bin, args?}, bin absolute or repo-relative;
// jobs.json is that array or {jobs: [...]}. Log row: {name, exit_code, stderr_tail, ...}.
// TL3 gap: the OS scheduler (Task Scheduler / launchd / systemd / cron) is covered by tests/install only.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-jobs-"));
const STATE = path.join(TMP, "agents-state");
const LOG = path.join(STATE, "logs", "nightly-jobs.jsonl");
const ORDER = path.join(TMP, "order.txt");
const BIN = path.join(F.ROOT, "bin", "nightly-jobs");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => { fs.rmSync(STATE, { recursive: true, force: true }); fs.rmSync(ORDER, { force: true }); });

// job(name, code) — a fixture job script that appends its name to ORDER, writes stderr, exits with code.
function job(name, code) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `require("fs").appendFileSync(${JSON.stringify(ORDER)}, ${JSON.stringify(name)} + "\\n");\n`
    + `process.stderr.write("first line\\n${name}-tail\\n");\nprocess.exit(${code});\n`);
  return { name, bin: file };
}
function run(jobs) {
  const jobsFile = path.join(TMP, "jobs.json");
  fs.writeFileSync(jobsFile, JSON.stringify(jobs));
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, WORKFLOW_STATE_DIR: path.join(TMP, "wf"), WORKFLOW_PLANS_DIR: path.join(TMP, "plans") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [BIN, "--jobs", jobsFile], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.ok(fs.existsSync(BIN), "bin/nightly-jobs does not exist");
  assert.ok(!/Cannot find module|SyntaxError/.test(r.stderr || ""), `the runner did not load: ${String(r.stderr).slice(0, 300)}`);
  return r;
}
const order = () => (fs.existsSync(ORDER) ? fs.readFileSync(ORDER, "utf8").split("\n").filter(Boolean) : []);

caseBegin("runs-in-order-and-continues", "bin/lib/nightly-jobs/run.js");
test("3228 S6: jobs run in list order and the ones after a failure still run", () => {
  run([job("first", 0), job("broken", 3), job("last", 0)]);
  assert.deepStrictEqual(order(), ["first", "broken", "last"]);
});
test("3228 S6: any failed job -> exit 1", () => {
  assert.strictEqual(run([job("first", 0), job("broken", 3), job("last", 0)]).status, 1);
});
test("3228 S6: every job succeeding -> exit 0", () => {
  assert.strictEqual(run([job("first", 0), job("last", 0)]).status, 0);
});
test("3228 S6: a job whose bin does not exist counts as failed and the next job still runs", () => {
  const r = run([{ name: "ghost", bin: path.join(TMP, "no-such-job.js") }, job("last", 0)]);
  assert.deepStrictEqual([r.status, order()], [1, ["last"]]);
});
caseEnd();

caseBegin("job-log-rows", "bin/lib/nightly-jobs/run.js");
test("3228 S6: one log row per job with its name, exit code and the tail of its stderr", () => {
  run([job("first", 0), job("broken", 3), job("last", 0)]);
  const rows = F.readLines(LOG);
  assert.deepStrictEqual(rows.map((r) => [r.name, r.exit_code]), [["first", 0], ["broken", 3], ["last", 0]]);
  assert.match(String(rows[1].stderr_tail), /broken-tail/);
});
test("3228 S6: a second night appends rows instead of replacing them", () => {
  run([job("first", 0)]);
  run([job("first", 0)]);
  assert.strictEqual(F.readLines(LOG).length, 2);
});
test("3228 S6: a log row that cannot be appended -> exit 1 even when every job succeeded; the next jobs still run", () => {
  fs.mkdirSync(LOG, { recursive: true });
  const r = run([job("first", 0), job("last", 0)]);
  assert.deepStrictEqual([r.status, order()], [1, ["first", "last"]], String(r.stderr).slice(0, 300));
  assert.match(String(r.stderr), /cannot append to/);
});
caseEnd();

caseBegin("real-job-list", "bin/lib/nightly-jobs/jobs.json");
// PM (PML2): audit-test-debt runs run-all --all under a 6h watchdog, so qcd-kpi measure runs first and never
// waits for it (Q2 reads audit's last-run instead).
test("3228 S6: jobs.json runs qcd-kpi measure, then audit-test-debt", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(F.ROOT, "bin", "lib", "nightly-jobs", "jobs.json"), "utf8"));
  const jobs = Array.isArray(raw) ? raw : raw.jobs;
  assert.deepStrictEqual(jobs.map((j) => j.name), ["qcd-kpi", "audit-test-debt"]);
  assert.deepStrictEqual(jobs[0], { name: "qcd-kpi", bin: "bin/qcd-kpi", args: ["measure"] });
  assert.deepStrictEqual([jobs[1].name, jobs[1].bin], ["audit-test-debt", "bin/audit-test-debt"]);
});
test("3228 S6: every job's bin exists in the repo", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(F.ROOT, "bin", "lib", "nightly-jobs", "jobs.json"), "utf8"));
  for (const j of Array.isArray(raw) ? raw : raw.jobs) {
    const p = path.isAbsolute(j.bin) ? j.bin : path.join(F.ROOT, j.bin);
    assert.ok(fs.existsSync(p), `${j.name}: ${j.bin}`);
  }
});
// No --jobs: a copy of bin/ + hooks/ runs with its own jobs.json; each listed bin in the copy is replaced by
// a fixture job, so the real audit-test-debt never runs. Assumed: repo-relative bins resolve against the
// runner's own checkout root.
test("3228 S6: without --jobs the runner reads its own jobs.json and runs qcd-kpi, then audit-test-debt", () => {
  const COPY = path.join(TMP, "checkout");
  fs.rmSync(COPY, { recursive: true, force: true });
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(F.ROOT, d), path.join(COPY, d), { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
  const raw = JSON.parse(fs.readFileSync(path.join(COPY, "bin", "lib", "nightly-jobs", "jobs.json"), "utf8"));
  for (const j of Array.isArray(raw) ? raw : raw.jobs) {
    assert.ok(!path.isAbsolute(j.bin), `${j.name}: an absolute bin cannot be swapped in the copy`);
    fs.copyFileSync(job(j.name, 0).bin, path.join(COPY, j.bin));
  }
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, WORKFLOW_STATE_DIR: path.join(TMP, "wf"), WORKFLOW_PLANS_DIR: path.join(TMP, "plans") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [path.join(COPY, "bin", "nightly-jobs")], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.deepStrictEqual([r.status, order()], [0, ["qcd-kpi", "audit-test-debt"]], String(r.stderr).slice(0, 300));
  assert.deepStrictEqual(F.readLines(LOG).map((x) => x.name), ["qcd-kpi", "audit-test-debt"], "the qcd-kpi log row comes first");
});
caseEnd();
