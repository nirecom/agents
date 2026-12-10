"use strict";
// Tests: bin/lib/nightly-jobs/bash.js, bin/lib/nightly-jobs/run.js, bin/nightly-jobs
// Tags: TL2, scope:issue-specific, nightly-jobs, git-bash, bash-path, scheduler, test-debt, pwsh-not-required
// #2488: `bin/nightly-jobs --resolve-bash` prints the task's bash (NIGHTLY_JOBS_BASH, else Git Bash on win32, else
// bash on PATH) once `<bash> -c "uname -s"` exits 0 (and says MINGW/MSYS/CYGWIN on win32), else exits 1 naming
// NIGHTLY_JOBS_BASH and AUDIT_TEST_DEBT_SCHEDULE=off. `--bash <p> --jobs <f>` gives each job AGENTS_BASH_PATH=<p>.
// The fake bash is a bash that keeps PATH order (Git's usr\bin\bash.exe on win32) with a stub `uname` first on
// PATH. Child envs drop AGENTS_BASH_PATH and NIGHTLY_JOBS_BASH: the nightly run-all inherits them.
// TL3 gap: a real scheduler firing `node bin/nightly-jobs --bash <p>` under a System32-first PATH (bash = WSL) is
// not run here; the detail plan's Steps 9 and 10 check it on a real host.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "nj-bash-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const BIN = path.join(ROOT, "bin", "nightly-jobs");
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

// childEnv(extra, pathHead) — process.env without the bash knobs and the session id, <pathHead> first on PATH.
function childEnv(extra, pathHead) {
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: path.join(TMP, "state") });
  for (const k of ["AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH", "CLAUDE_CODE_SESSION_ID"]) delete env[k];
  if (pathHead) {
    const key = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
    env[key] = `${pathHead}${path.delimiter}${env[key] || ""}`;
  }
  return Object.assign(env, extra);
}

function runner(args, env) {
  const r = spawnSync(process.execPath, [BIN].concat(args), { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.error, undefined, `bin/nightly-jobs did not run: ${r.error}`);
  return r;
}
const resolveWith = (bash, unameLine, code) => runner(["--resolve-bash"], childEnv({ NIGHTLY_JOBS_BASH: bash }, unameDir(unameLine, code)));

caseBegin("fixture-plain-bash-sees-the-stub-uname", "bin/lib/nightly-jobs/bash.js");
test("fixture: the plain bash runs the stub uname first on PATH", () => {
  assert.ok(fs.existsSync(BASH), `no plain bash at ${BASH}`);
  const r = spawnSync(BASH, ["-c", "uname -s"], { env: childEnv({}, unameDir("MINGW64_NT-fixture")), encoding: "utf8", timeout: 30000 });
  assert.equal(r.stdout.trim(), "MINGW64_NT-fixture", r.stderr);
});
caseEnd();

caseBegin("resolve-bash-override-prints-its-path", "bin/lib/nightly-jobs/bash.js");
test("--resolve-bash: NIGHTLY_JOBS_BASH whose uname says MINGW64 -> exit 0 and that path on stdout", () => {
  const r = resolveWith(BASH, "MINGW64_NT-10.0-26300");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(norm(r.stdout), norm(BASH));
});
caseEnd();

caseBegin("resolve-bash-non-msys-override-refused-on-win32", "bin/lib/nightly-jobs/bash.js");
test("--resolve-bash: a bash whose uname says Linux -> exit 1 naming both ways out on win32 (exit 0 elsewhere)", () => {
  const r = resolveWith(BASH, "Linux");
  if (!WIN) {
    assert.equal(r.status, 0, `off win32 only the exit of uname -s counts: ${r.stderr}`);
    return;
  }
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /NIGHTLY_JOBS_BASH/);
  assert.match(r.stderr, /AUDIT_TEST_DEBT_SCHEDULE=off/);
  assert.equal(r.stdout.trim(), "", "a refused bash prints no path");
});
caseEnd();

caseBegin("resolve-bash-missing-or-broken-bash-exits-1", "bin/lib/nightly-jobs/bash.js");
test("--resolve-bash: NIGHTLY_JOBS_BASH naming no file -> exit 1 naming both ways out", () => {
  const r = resolveWith(path.join(TMP, "no-such-bash.exe"), "MINGW64_NT-10.0");
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /NIGHTLY_JOBS_BASH/);
  assert.match(r.stderr, /AUDIT_TEST_DEBT_SCHEDULE=off/);
  assert.equal(r.stdout.trim(), "");
});
test("--resolve-bash: a bash whose `uname -s` exits non-zero -> exit 1", () => {
  const r = resolveWith(BASH, "MINGW64_NT-10.0", 3);
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /NIGHTLY_JOBS_BASH/);
});
caseEnd();

// envJob() — a job list whose one job writes its own AGENTS_BASH_PATH (null when unset) to a JSON file.
function envJob() {
  seq += 1;
  const out = path.join(TMP, `env-${seq}.json`);
  const script = path.join(TMP, `env-job-${seq}.js`);
  fs.writeFileSync(script, `const v = process.env.AGENTS_BASH_PATH;\nrequire("fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(v === undefined ? null : v));\n`);
  const jobs = path.join(TMP, `jobs-${seq}.json`);
  fs.writeFileSync(jobs, JSON.stringify([{ name: "env", bin: script }]));
  return { jobs, out, read: () => JSON.parse(fs.readFileSync(out, "utf8")) };
}

caseBegin("bash-flag-reaches-every-job-env", "bin/lib/nightly-jobs/run.js");
test("--bash <p> --jobs <f>: the job sees AGENTS_BASH_PATH=<p>", () => {
  const j = envJob();
  const r = runner(["--bash", BASH, "--jobs", j.jobs], childEnv({}));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(j.read(), BASH);
});
caseEnd();

caseBegin("no-bash-flag-adds-no-env", "bin/lib/nightly-jobs/run.js");
test("--jobs <f> without --bash: the job's env has no AGENTS_BASH_PATH", () => {
  const j = envJob();
  const r = runner(["--jobs", j.jobs], childEnv({}));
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
  const jobs = path.join(TMP, `keys-jobs-${seq}.json`);
  fs.writeFileSync(jobs, JSON.stringify([{ name: "keys", bin: script }]));
  return { jobs, read: () => JSON.parse(fs.readFileSync(out, "utf8")) };
}

caseBegin("inherited-bash-env-is-dropped-or-overridden", "bin/lib/nightly-jobs/run.js");
for (const key of ["AGENTS_BASH_PATH", "Agents_Bash_Path"]) {
  test(`an inherited ${key} without --bash: the job's env holds no AGENTS_BASH_PATH key in any case`, () => {
    const j = keysJob();
    const r = runner(["--jobs", j.jobs], childEnv({ [key]: path.join(TMP, "inherited-bash") }));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(j.read(), []);
  });
  test(`an inherited ${key} with --bash <p>: the job sees exactly AGENTS_BASH_PATH=<p>, not the inherited value`, () => {
    const j = keysJob();
    const r = runner(["--bash", BASH, "--jobs", j.jobs], childEnv({ [key]: path.join(TMP, "inherited-bash") }));
    assert.equal(r.status, 0, r.stderr);
    const got = j.read();
    assert.equal(got.length, 1, JSON.stringify(got));
    assert.equal(got[0][0].toUpperCase(), "AGENTS_BASH_PATH");
    assert.equal(got[0][1], BASH);
  });
}
caseEnd();

caseBegin("bad-bash-arguments-exit-2", "bin/nightly-jobs");
test("bin/nightly-jobs: malformed --bash / --resolve-bash combinations exit 2 and run no job", () => {
  const j = envJob();
  const cases = [
    ["--bash without a value", ["--bash"]],
    ["--bash with an empty value", ["--bash", "", "--jobs", j.jobs]],
    ["--bash twice", ["--bash", BASH, "--bash", BASH, "--jobs", j.jobs]],
    ["--bash with --mark-installed", ["--bash", BASH, "--mark-installed", "cron"]],
    ["--bash with --clear-install-marker", ["--bash", BASH, "--clear-install-marker"]],
    ["--resolve-bash with an extra argument", ["--resolve-bash", "x"]],
    ["--resolve-bash with --bash", ["--resolve-bash", "--bash", BASH]],
  ];
  for (const [label, args] of cases) {
    const r = runner(args, childEnv({}));
    assert.equal(r.status, 2, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /Usage: nightly-jobs/, label);
  }
  assert.equal(fs.existsSync(j.out), false, "no job ran");
});
caseEnd();

// TL1 of resolveNightlyBash({env, platform, spawn, existsSync}) -> {ok, path, reason} with every input injected:
// spawn answers `uname -s` with <uname> and records its command; existsSync answers true only under <present>.
const fwd = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
function resolveCase({ env = {}, platform, uname = "MINGW64_NT-10.0", present = [] }) {
  const { resolveNightlyBash } = require(path.join(ROOT, "bin", "lib", "nightly-jobs", "bash.js"));
  const spawned = [];
  const spawn = (cmd, args) => { spawned.push({ cmd, args }); return { status: 0, stdout: `${uname}\n`, stderr: "" }; };
  const existsSync = (p) => present.some((d) => fwd(p) === fwd(d) || fwd(p).startsWith(`${fwd(d)}/`));
  return { r: resolveNightlyBash({ env, platform, spawn, existsSync }), spawned };
}
const PF = "C:\\Program Files";
const GIT_BASH = path.win32.join(PF, "Git", "bin", "bash.exe");
const OVERRIDE = "D:\\tools\\msys\\usr\\bin\\bash.exe";

caseBegin("resolve-nightly-bash-table", "bin/lib/nightly-jobs/bash.js");
test("resolveNightlyBash: win32 without an override -> Git's bin\\bash.exe (resolveGitBash), checked by uname", () => {
  const { r, spawned } = resolveCase({ platform: "win32", env: { ProgramFiles: PF, PATH: "" }, present: [path.win32.join(PF, "Git")] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(fwd(r.path), fwd(GIT_BASH));
  assert.ok(spawned.some((s) => fwd(s.cmd) === fwd(GIT_BASH) && (s.args || []).includes("uname -s")), JSON.stringify(spawned));
});
test("resolveNightlyBash: linux without an override -> the bash on PATH", () => {
  const { r, spawned } = resolveCase({ platform: "linux", env: { PATH: "/usr/bin:/bin" }, uname: "Linux", present: ["/usr/bin/bash", "/bin/bash"] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.path), /(^|\/)bash$/);
  assert.ok(spawned.length > 0, "uname -s was run");
});
test("resolveNightlyBash: win32 override whose uname says MSYS_NT-10.0 or CYGWIN_NT-10.0 -> ok (table)", () => {
  for (const uname of ["MSYS_NT-10.0", "CYGWIN_NT-10.0", "MINGW64_NT-10.0"]) {
    const { r } = resolveCase({ platform: "win32", env: { NIGHTLY_JOBS_BASH: OVERRIDE, PATH: "" }, uname, present: [OVERRIDE] });
    assert.equal(r.ok, true, `${uname}: ${JSON.stringify(r)}`);
    assert.equal(fwd(r.path), fwd(OVERRIDE), uname);
  }
});
test("resolveNightlyBash: win32 override whose uname says Linux (WSL) -> refused naming both ways out", () => {
  const { r } = resolveCase({ platform: "win32", env: { NIGHTLY_JOBS_BASH: OVERRIDE, PATH: "" }, uname: "Linux", present: [OVERRIDE] });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(String(r.reason), /NIGHTLY_JOBS_BASH/);
  assert.match(String(r.reason), /AUDIT_TEST_DEBT_SCHEDULE=off/);
});
test("resolveNightlyBash: win32 with no Git for Windows root -> ok:false naming NIGHTLY_JOBS_BASH and AUDIT_TEST_DEBT_SCHEDULE=off", () => {
  const { r } = resolveCase({ platform: "win32", env: { PATH: "" }, present: [] });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(String(r.reason), /NIGHTLY_JOBS_BASH/);
  assert.match(String(r.reason), /AUDIT_TEST_DEBT_SCHEDULE=off/);
});
caseEnd();
