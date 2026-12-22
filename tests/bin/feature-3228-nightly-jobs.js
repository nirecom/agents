"use strict";
// Tests: bin/nightly-jobs, bin/lib/nightly-jobs/run.js, bin/lib/nightly-jobs/jobs.json
// Tags: TL1, scope:issue-specific, nightly-jobs, issue-3228, scheduler, job-log, install-marker, child-env-path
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
// swapInFixtureJobs(copy) — replaces every bin of the copy's jobs.json with one fixture per bin; jobs sharing a
// bin are told apart by the args it receives, so ORDER holds the job name (or `unlisted <argv>`).
function swapInFixtureJobs(copy) {
  const raw = JSON.parse(fs.readFileSync(path.join(copy, "bin", "lib", "nightly-jobs", "jobs.json"), "utf8"));
  const byBin = new Map();
  for (const j of Array.isArray(raw) ? raw : raw.jobs) {
    assert.ok(!path.isAbsolute(j.bin), `${j.name}: an absolute bin cannot be swapped in the copy`);
    byBin.set(j.bin, Object.assign(byBin.get(j.bin) || {}, { [JSON.stringify(j.args || [])]: j.name }));
  }
  for (const [bin, names] of byBin) {
    fs.writeFileSync(path.join(copy, bin), `const key = JSON.stringify(process.argv.slice(2));\n`
      + `require("fs").appendFileSync(${JSON.stringify(ORDER)}, (${JSON.stringify(names)}[key] || "unlisted " + key) + "\\n");\n`);
  }
}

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

caseBegin("job-stdout-tail", "bin/lib/nightly-jobs/run.js");
// #2488 D13: the job's stdout is piped, relayed to the runner's stdout and kept as the row's stdout_tail; both
// tails pass redactSecrets before they reach the jsonl. The token is built at run time (no literal in this file).
const FAKE_TOKEN = ["gh", "p_", require("node:crypto").randomBytes(18).toString("hex")].join("");
function loudJob(name) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `process.stdout.write("out first\\n${name}-out-tail leak ${FAKE_TOKEN}\\n");\n`
    + `process.stderr.write("${name}-err-tail leak ${FAKE_TOKEN}\\n");\n`);
  return { name, bin: file };
}
test("2488 D13: a job's stdout line is in the row's stdout_tail and relayed to the runner's stdout", () => {
  const r = run([loudJob("loud")]);
  const row = F.readLines(LOG)[0];
  assert.match(String(row && row.stdout_tail), /loud-out-tail/, JSON.stringify(row));
  assert.match(String(r.stdout), /^loud-out-tail/m);
  // Every line arrives whole and in order: relayed as written, kept in the tail with only the token redacted.
  assert.ok(String(r.stdout).includes(`out first\nloud-out-tail leak ${FAKE_TOKEN}\n`), String(r.stdout).slice(0, 300));
  assert.strictEqual(row.stdout_tail, "out first\nloud-out-tail leak <redacted>");
});
// printJob(name, text) — a fixture job that writes text to stdout as-is.
function printJob(name, text) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `process.stdout.write(${JSON.stringify(text)});\n`);
  return { name, bin: file };
}
test("2488 D13: a job printing 25 lines keeps only the last 20 in stdout_tail", () => {
  const lines = Array.from({ length: 25 }, (_, i) => `L${String(i + 1).padStart(2, "0")}`);
  run([printJob("many", lines.join("\n") + "\n")]);
  const row = F.readLines(LOG)[0];
  assert.strictEqual(row && row.stdout_tail, lines.slice(-20).join("\n"), JSON.stringify(row));
});
test("2488 D13: a job printing over 4000 chars keeps only the last 4000 in stdout_tail", () => {
  run([printJob("wide", "a".repeat(4500) + "END\n")]);
  const row = F.readLines(LOG)[0];
  assert.strictEqual(row && row.stdout_tail, "a".repeat(3997) + "END", JSON.stringify(row).slice(0, 300));
});
test("2488 D13: a ghp_-shaped token becomes <redacted> in both stdout_tail and stderr_tail", () => {
  run([loudJob("loud")]);
  const row = F.readLines(LOG)[0];
  for (const k of ["stdout_tail", "stderr_tail"]) {
    assert.strictEqual(typeof row[k], "string", `${k} missing: ${JSON.stringify(Object.keys(row))}`);
    assert.ok(!row[k].includes(FAKE_TOKEN), `${k} keeps the token`);
    assert.match(row[k], /loud-(out|err)-tail leak <redacted>/, k);
  }
});
test("2488 D13: the log file itself never holds the token", () => {
  run([loudJob("loud")]);
  assert.ok(!fs.readFileSync(LOG, "utf8").includes(FAKE_TOKEN));
});
caseEnd();

caseBegin("real-job-list", "bin/lib/nightly-jobs/jobs.json");
// PM (PML2): audit-test-debt runs run-all --all under a 6h watchdog, so both qcd-kpi jobs run first and never
// wait for it (Q2 reads audit's last-run instead).
const REAL_ORDER = ["qcd-kpi", "qcd-kpi-backfill", "audit-test-debt"];
test("3228 S6: jobs.json runs qcd-kpi measure, then qcd-kpi backfill, then audit-test-debt", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(F.ROOT, "bin", "lib", "nightly-jobs", "jobs.json"), "utf8"));
  const jobs = Array.isArray(raw) ? raw : raw.jobs;
  assert.deepStrictEqual(jobs.map((j) => j.name), REAL_ORDER);
  assert.deepStrictEqual(jobs[0], { name: "qcd-kpi", bin: "bin/qcd-kpi", args: ["measure"] });
  assert.deepStrictEqual(jobs[1], { name: "qcd-kpi-backfill", bin: "bin/qcd-kpi", args: ["backfill"] });
  assert.deepStrictEqual([jobs[2].name, jobs[2].bin], ["audit-test-debt", "bin/audit-test-debt"]);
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
test("3228 S6: without --jobs the runner reads its own jobs.json and runs measure, backfill, audit-test-debt", () => {
  const COPY = path.join(TMP, "checkout");
  fs.rmSync(COPY, { recursive: true, force: true });
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(F.ROOT, d), path.join(COPY, d), { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
  swapInFixtureJobs(COPY);
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, WORKFLOW_STATE_DIR: path.join(TMP, "wf"), WORKFLOW_PLANS_DIR: path.join(TMP, "plans") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [path.join(COPY, "bin", "nightly-jobs")], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.deepStrictEqual([r.status, order()], [0, REAL_ORDER], String(r.stderr).slice(0, 300));
  assert.deepStrictEqual(F.readLines(LOG).map((x) => x.name), REAL_ORDER, "the qcd-kpi log rows come first");
});
caseEnd();

const baseEnv = () => {
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: STATE, WORKFLOW_STATE_DIR: path.join(TMP, "wf"), WORKFLOW_PLANS_DIR: path.join(TMP, "plans") });
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
};
const sameDir = (a, b) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

caseBegin("child-env-path", "bin/lib/nightly-jobs/run.js");
// #3228 reopen D3: the job child gets the runner's env with dirname(process.execPath) prepended to the PATH key,
// found case-insensitively (Windows may spell it `Path`); with no such key a `PATH` is created.
const ENV_OUT = path.join(TMP, "env.json");
const FAKE_DIR = path.join(TMP, "fake-path-entry");
function envJob() {
  const file = path.join(TMP, "env-job.js");
  fs.writeFileSync(file, "const e = process.env;\nconst keys = Object.keys(e).filter((k) => k.toLowerCase() === \"path\");\n"
    + `require("fs").writeFileSync(${JSON.stringify(ENV_OUT)}, JSON.stringify({ keys, value: keys.length ? e[keys[0]] : null }));\n`);
  return { name: "env", bin: file };
}
// runWithPathKey(key, value) -> {keys, value} the job child saw; key null runs the runner with no PATH-like key.
function runWithPathKey(key, value) {
  const jobsFile = path.join(TMP, "jobs.json");
  fs.writeFileSync(jobsFile, JSON.stringify([envJob()]));
  const env = {};
  for (const [k, v] of Object.entries(baseEnv())) if (k.toLowerCase() !== "path") env[k] = v;
  if (key) env[key] = value;
  fs.rmSync(ENV_OUT, { force: true });
  const r = spawnSync(process.execPath, [BIN, "--jobs", jobsFile], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
  return JSON.parse(fs.readFileSync(ENV_OUT, "utf8"));
}
const entries = (v) => String(v).split(path.delimiter);
const ORIGINAL = `${FAKE_DIR}${path.delimiter}${process.env.PATH || process.env.Path || ""}`;
test("3228 D3: with a PATH key the job's PATH starts with the runner node's dir and keeps the rest", () => {
  const seen = runWithPathKey("PATH", ORIGINAL);
  assert.deepStrictEqual(seen.keys, ["PATH"]);
  assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), seen.value.slice(0, 300));
  assert.strictEqual(entries(seen.value).slice(1).join(path.delimiter), ORIGINAL);
});
test("3228 D3: a key spelled `Path` is the one rewritten; no second PATH key appears", () => {
  const seen = runWithPathKey("Path", ORIGINAL);
  assert.deepStrictEqual(seen.keys, ["Path"]);
  assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), seen.value.slice(0, 300));
  assert.strictEqual(entries(seen.value).slice(1).join(path.delimiter), ORIGINAL);
});
test("3228 D3: no PATH-like key at all -> the job gets a PATH holding the runner node's dir", () => {
  const seen = runWithPathKey(null);
  assert.deepStrictEqual(seen.keys, ["PATH"]);
  assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), String(seen.value).slice(0, 300));
});
caseEnd();

caseBegin("install-marker-cli", "bin/nightly-jobs");
// #3228 reopen D4: `--mark-installed <scheduler>` writes <log dir>/nightly-install.json {ts, scheduler, node};
// `--clear-install-marker` removes it. Neither runs a job: they go through a checkout copy whose jobs are fixtures.
const MARKER = path.join(STATE, "logs", "nightly-install.json");
let markerCopy = null;
function markerCheckout() {
  if (markerCopy) return markerCopy;
  const COPY = path.join(TMP, "marker-checkout");
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(F.ROOT, d), path.join(COPY, d), { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
  swapInFixtureJobs(COPY);
  markerCopy = path.join(COPY, "bin", "nightly-jobs");
  return markerCopy;
}
const cli = (...args) => spawnSync(process.execPath, [markerCheckout(), ...args], { cwd: TMP, env: baseEnv(), encoding: "utf8", timeout: 60000 });
const readMarker = () => JSON.parse(fs.readFileSync(MARKER, "utf8"));
test("3228 D4: --mark-installed <scheduler> writes the marker under AGENTS_STATE_DIR with ts, scheduler and node", () => {
  const r = cli("--mark-installed", "task-scheduler");
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
  const m = readMarker();
  assert.strictEqual(m.scheduler, "task-scheduler");
  assert.ok(typeof m.node === "string" && m.node.length > 0, JSON.stringify(m));
  assert.ok(Number.isFinite(Date.parse(m.ts)), JSON.stringify(m));
});
test("3228 D4: --mark-installed runs no job and writes no nightly-jobs.jsonl row", () => {
  cli("--mark-installed", "cron");
  assert.deepStrictEqual([order(), fs.existsSync(LOG)], [[], false]);
});
test("3228 D4: marking again replaces the marker (one file, the latest scheduler)", () => {
  assert.strictEqual(cli("--mark-installed", "cron").status, 0);
  assert.strictEqual(cli("--mark-installed", "systemd").status, 0);
  assert.strictEqual(readMarker().scheduler, "systemd");
  assert.deepStrictEqual(fs.readdirSync(path.dirname(MARKER)).filter((f) => f.startsWith("nightly-install")), ["nightly-install.json"]);
});
test("3228 D4: --clear-install-marker removes the marker and runs no job", () => {
  assert.strictEqual(cli("--mark-installed", "launchd").status, 0);
  const r = cli("--clear-install-marker");
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
  assert.deepStrictEqual([fs.existsSync(MARKER), order()], [false, []]);
});
test("3228 D4: --clear-install-marker with no marker succeeds (idempotent)", () => {
  const r = cli("--clear-install-marker");
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
  assert.strictEqual(fs.existsSync(MARKER), false);
});
test("3228 D4: --mark-installed without a scheduler fails and writes no marker", () => {
  const r = cli("--mark-installed");
  assert.notStrictEqual(r.status, 0);
  assert.deepStrictEqual([fs.existsSync(MARKER), order()], [false, []]);
});
caseEnd();
