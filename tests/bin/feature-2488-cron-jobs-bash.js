"use strict";
// Tests: bin/lib/cron-jobs/bash.js, bin/lib/cron-jobs/run.js, bin/lib/cron-jobs/cli.js, bin/cron-jobs
// Tags: TL2, scope:issue-specific, cron-jobs, git-bash, bash-path, scheduler, test-debt, pwsh-not-required
// #2488, renamed by #3383: `bin/cron-jobs resolve-bash` prints the timer's bash (CRON_JOBS_BASH, else Git Bash on win32,
// else bash on PATH) once `<bash> -c "uname -s"` exits 0 (and says MINGW/MSYS/CYGWIN on win32), else exits 1 naming
// CRON_JOBS_BASH and RUN_AUDIT_TEST_DEBT=off. `run --timer <name> --bash <p>` gives each job AGENTS_BASH_PATH=<p>.
// The fake bash keeps PATH order (Git's usr\bin\bash.exe on win32) with a stub `uname` first on PATH. Child envs drop
// AGENTS_BASH_PATH and CRON_JOBS_BASH: a run-all started by cron jobs inherits them.
// TL3 gap: a real scheduler firing `node bin/cron-jobs run --timer <name> --bash <p>` under a System32-first PATH
// (bash = WSL) is not run here; the detail plan's real-host steps check it.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { TIMER, jobRow, makeRunner } = require("./feature-3228-cron-jobs/runner");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cj-bash-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const R = makeRunner(TMP);

const ROOT = path.resolve(__dirname, "..", "..");
const BIN = path.join(ROOT, "bin", "cron-jobs");
const WIN = process.platform === "win32";
const norm = (p) => String(p || "").trim().replace(/\\/g, "/").toLowerCase();

// plainBash() — a bash that keeps the caller's PATH order: Git's usr/bin/bash.exe on win32 (bin/bash.exe puts
// /usr/bin first), else bash on PATH.
function plainBash() {
  if (WIN) {
    const exec = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
    return path.resolve(exec, "..", "..", "..", "usr", "bin", "bash.exe");
  }
  return spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
}
const BASH = plainBash();

let seq = 0;
// unameDir(line, code) — a dir whose `uname` prints <line> and exits <code>.
function unameDir(line, code = 0) {
  seq += 1;
  const dir = path.join(TMP, `uname-${seq}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "uname"), `#!/bin/sh\necho '${line}'\nexit ${code}\n`, { mode: 0o755 });
  return dir;
}

// childEnv(extra, pathHead) — the runner fixture's env (temp HOME, no bash knob), <pathHead> first on PATH.
function childEnv(extra, pathHead) {
  const env = R.env();
  if (pathHead) {
    const key = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
    env[key] = `${pathHead}${path.delimiter}${env[key] || ""}`;
  }
  return Object.assign(env, extra);
}

// resolve-bash reads no timer and runs no job, so the real entry is safe to spawn.
function resolveWith(bash, unameLine, code) {
  const env = childEnv({ CRON_JOBS_BASH: bash }, unameDir(unameLine, code));
  const r = spawnSync(process.execPath, [BIN, "resolve-bash"], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.error, undefined, `bin/cron-jobs did not run: ${r.error}`);
  return r;
}

caseBegin("fixture-plain-bash-sees-the-stub-uname", "bin/lib/cron-jobs/bash.js");
test("fixture: the plain bash runs the stub uname first on PATH", () => {
  assert.ok(fs.existsSync(BASH), `no plain bash at ${BASH}`);
  const r = spawnSync(BASH, ["-c", "uname -s"], { env: childEnv({}, unameDir("MINGW64_NT-fixture")), encoding: "utf8", timeout: 30000 });
  assert.equal(r.stdout.trim(), "MINGW64_NT-fixture", r.stderr);
});
caseEnd();

caseBegin("resolve-bash-override-prints-its-path", "bin/lib/cron-jobs/bash.js");
test("resolve-bash: CRON_JOBS_BASH whose uname says MINGW64 -> exit 0 and that path on stdout", () => {
  const r = resolveWith(BASH, "MINGW64_NT-10.0-26300");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(norm(r.stdout), norm(BASH));
});
caseEnd();

caseBegin("resolve-bash-non-msys-override-refused-on-win32", "bin/lib/cron-jobs/bash.js");
test("resolve-bash: a bash whose uname says Linux -> exit 1 naming both ways out on win32 (exit 0 elsewhere)", () => {
  const r = resolveWith(BASH, "Linux");
  if (!WIN) {
    assert.equal(r.status, 0, `off win32 only the exit of uname -s counts: ${r.stderr}`);
    return;
  }
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /CRON_JOBS_BASH/);
  assert.match(r.stderr, /RUN_AUDIT_TEST_DEBT=off/);
  assert.equal(r.stdout.trim(), "", "a refused bash prints no path");
});
caseEnd();

caseBegin("resolve-bash-missing-or-broken-bash-exits-1", "bin/lib/cron-jobs/bash.js");
test("resolve-bash: CRON_JOBS_BASH naming no file -> exit 1 naming both ways out", () => {
  const r = resolveWith(path.join(TMP, "no-such-bash.exe"), "MINGW64_NT-10.0");
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /CRON_JOBS_BASH/);
  assert.match(r.stderr, /RUN_AUDIT_TEST_DEBT=off/);
  assert.equal(r.stdout.trim(), "");
});
test("resolve-bash: a bash whose `uname -s` exits non-zero -> exit 1", () => {
  const r = resolveWith(BASH, "MINGW64_NT-10.0", 3);
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /CRON_JOBS_BASH/);
});
caseEnd();

// envJob() — a job list whose one job writes its own AGENTS_BASH_PATH (null when unset) to a JSON file.
function envJob() {
  seq += 1;
  const out = path.join(TMP, `env-${seq}.json`);
  const script = path.join(TMP, `env-job-${seq}.js`);
  fs.writeFileSync(script, `const v = process.env.AGENTS_BASH_PATH;\nrequire("fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(v === undefined ? null : v));\n`);
  return { jobs: [jobRow("env", script)], out, read: () => JSON.parse(fs.readFileSync(out, "utf8")) };
}
// runJobs(args, jobs, extra) — one `run` with <args> in its own state dir, so no earlier case has done the job.
function runJobs(args, jobs, extra) {
  seq += 1;
  return R.run(["run", ...TIMER, ...args], { jobs, env: childEnv(Object.assign({ AGENTS_STATE_DIR: path.join(TMP, `state-${seq}`) }, extra)) });
}

caseBegin("bash-flag-reaches-every-job-env", "bin/lib/cron-jobs/run.js");
test("run --bash <p>: the job sees AGENTS_BASH_PATH=<p>", () => {
  const j = envJob();
  const r = runJobs(["--bash", BASH], j.jobs);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(j.read(), BASH);
});
caseEnd();

caseBegin("no-bash-flag-adds-no-env", "bin/lib/cron-jobs/run.js");
test("run without --bash: the job's env has no AGENTS_BASH_PATH", () => {
  const j = envJob();
  const r = runJobs([], j.jobs);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(j.read(), null);
});
caseEnd();

// keysJob() — a job list whose one job writes every [key, value] of its env whose key is AGENTS_BASH_PATH in any case.
function keysJob() {
  seq += 1;
  const out = path.join(TMP, `keys-${seq}.json`);
  const script = path.join(TMP, `keys-job-${seq}.js`);
  fs.writeFileSync(script, `const e = Object.entries(process.env).filter(([k]) => k.toUpperCase() === "AGENTS_BASH_PATH");\nrequire("fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(e));\n`);
  return { jobs: [jobRow("keys", script)], read: () => JSON.parse(fs.readFileSync(out, "utf8")) };
}

caseBegin("inherited-bash-env-is-dropped-or-overridden", "bin/lib/cron-jobs/run.js");
for (const key of ["AGENTS_BASH_PATH", "Agents_Bash_Path"]) {
  test(`an inherited ${key} without --bash: the job's env holds no AGENTS_BASH_PATH key in any case`, () => {
    const j = keysJob();
    const r = runJobs([], j.jobs, { [key]: path.join(TMP, "inherited-bash") });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(j.read(), []);
  });
  test(`an inherited ${key} with --bash <p>: the job sees exactly AGENTS_BASH_PATH=<p>, not the inherited value`, () => {
    const j = keysJob();
    const r = runJobs(["--bash", BASH], j.jobs, { [key]: path.join(TMP, "inherited-bash") });
    assert.equal(r.status, 0, r.stderr);
    const got = j.read();
    assert.equal(got.length, 1, JSON.stringify(got));
    assert.equal(got[0][0].toUpperCase(), "AGENTS_BASH_PATH");
    assert.equal(got[0][1], BASH);
  });
}
caseEnd();

caseBegin("bad-bash-arguments-exit-2", "bin/lib/cron-jobs/cli.js");
for (const [label, args] of [
  ["run --bash without a value", ["run", ...TIMER, "--bash"]],
  ["run --bash with an empty value", ["run", ...TIMER, "--bash", ""]],
  ["run --bash twice", ["run", ...TIMER, "--bash", BASH, "--bash", BASH]],
  ["run --bash with the retired --mark-installed", ["run", ...TIMER, "--bash", BASH, "--mark-installed", "crontab"]],
  ["run --bash with the retired --clear-install-marker", ["run", ...TIMER, "--bash", BASH, "--clear-install-marker"]],
  ["resolve-bash with an extra argument", ["resolve-bash", "x"]],
  ["resolve-bash with --bash", ["resolve-bash", "--bash", BASH]],
  ["run without --timer", ["run", "--bash", BASH]],
  ["run with the retired --jobs", ["run", ...TIMER, "--jobs", "jobs.json"]],
]) {
  test(`cron-jobs: ${label} -> exit 2 with the usage, and no job runs`, () => {
    const j = envJob();
    const r = R.run(args, { jobs: j.jobs, env: childEnv({}) });
    assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /Usage: cron-jobs/);
    assert.equal(fs.existsSync(j.out), false, "no job ran");
  });
}
caseEnd();

// TL1 of resolveCronJobsBash({env, platform, spawn, existsSync}) -> {ok, path, reason} with every input injected:
// spawn answers `uname -s` with <uname> and records its command; existsSync answers true only under <present>.
const fwd = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
function resolveCase({ env = {}, platform, uname = "MINGW64_NT-10.0", present = [] }) {
  const { resolveCronJobsBash } = require(path.join(ROOT, "bin", "lib", "cron-jobs", "bash.js"));
  const spawned = [];
  const spawn = (cmd, args) => { spawned.push({ cmd, args }); return { status: 0, stdout: `${uname}\n`, stderr: "" }; };
  const existsSync = (p) => present.some((d) => fwd(p) === fwd(d) || fwd(p).startsWith(`${fwd(d)}/`));
  return { r: resolveCronJobsBash({ env, platform, spawn, existsSync }), spawned };
}
const PF = "C:\\Program Files";
const GIT_BASH = path.win32.join(PF, "Git", "bin", "bash.exe");
const OVERRIDE = "D:\\tools\\msys\\usr\\bin\\bash.exe";

caseBegin("resolve-cron-jobs-bash-table", "bin/lib/cron-jobs/bash.js");
test("resolveCronJobsBash: win32 without an override -> Git's bin\\bash.exe (resolveGitBash), checked by uname", () => {
  const { r, spawned } = resolveCase({ platform: "win32", env: { ProgramFiles: PF, PATH: "" }, present: [path.win32.join(PF, "Git")] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(fwd(r.path), fwd(GIT_BASH));
  assert.ok(spawned.some((s) => fwd(s.cmd) === fwd(GIT_BASH) && (s.args || []).includes("uname -s")), JSON.stringify(spawned));
});
test("resolveCronJobsBash: linux without an override -> the bash on PATH", () => {
  const { r, spawned } = resolveCase({ platform: "linux", env: { PATH: "/usr/bin:/bin" }, uname: "Linux", present: ["/usr/bin/bash", "/bin/bash"] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.path), /(^|\/)bash$/);
  assert.ok(spawned.length > 0, "uname -s was run");
});
test("resolveCronJobsBash: win32 override whose uname says MSYS_NT-10.0 or CYGWIN_NT-10.0 -> ok (table)", () => {
  for (const uname of ["MSYS_NT-10.0", "CYGWIN_NT-10.0", "MINGW64_NT-10.0"]) {
    const { r } = resolveCase({ platform: "win32", env: { CRON_JOBS_BASH: OVERRIDE, PATH: "" }, uname, present: [OVERRIDE] });
    assert.equal(r.ok, true, `${uname}: ${JSON.stringify(r)}`);
    assert.equal(fwd(r.path), fwd(OVERRIDE), uname);
  }
});
test("resolveCronJobsBash: win32 override whose uname says Linux (WSL) -> refused naming both ways out", () => {
  const { r } = resolveCase({ platform: "win32", env: { CRON_JOBS_BASH: OVERRIDE, PATH: "" }, uname: "Linux", present: [OVERRIDE] });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(String(r.reason), /CRON_JOBS_BASH/);
  assert.match(String(r.reason), /RUN_AUDIT_TEST_DEBT=off/);
});
test("resolveCronJobsBash: win32 with no Git for Windows root -> ok:false naming CRON_JOBS_BASH and RUN_AUDIT_TEST_DEBT=off", () => {
  const { r } = resolveCase({ platform: "win32", env: { PATH: "" }, present: [] });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(String(r.reason), /CRON_JOBS_BASH/);
  assert.match(String(r.reason), /RUN_AUDIT_TEST_DEBT=off/);
});
caseEnd();
