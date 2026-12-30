"use strict";
// Tests: bin/lib/bash-path.js, bin/lib/audit-test-debt/audit.js, bin/lib/test-compute-node/local.js
// Tags: TL2, scope:issue-specific, audit-test-debt, test-debt, bash-path, git-bash, nightly-jobs, pwsh-not-required, full-generation
// #2488: every bash the audit starts (tests/run-all.sh, select-tests.sh, heavy.sh, local-run-file.sh) is
// AGENTS_BASH_PATH when it is set, else "bash". A driver child patches child_process.spawnSync before it loads
// bin/audit-test-debt and logs the command each script was started with (node cannot spawn a .sh/.cmd shim on win32).
// TL3 gap: a real Task Scheduler / launchd run (System32-first PATH, bash = WSL) is not run here; the detail
// plan's Steps 9 and 10 check it on a real host.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");

const restore = isolate();
after(() => { restore(); S.cleanup(); });

const WIN = process.platform === "win32";
const SCRIPTS = ["run-all.sh", "select-tests.sh", "heavy.sh", "local-run-file.sh"];

// realBash() — an absolute bash that is not the bare name "bash": Git's usr/bin/bash.exe on win32, else bash on PATH.
function realBash() {
  if (WIN) {
    const exec = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
    return path.resolve(exec, "..", "..", "..", "usr", "bin", "bash.exe");
  }
  return spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
}

const DRIVER = `"use strict";
const cp = require("node:child_process");
const fs = require("node:fs");
const real = cp.spawnSync;
const NAMES = ${JSON.stringify(SCRIPTS)};
cp.spawnSync = function (cmd, args, opts) {
  const a0 = Array.isArray(args) && args.length ? String(args[0]) : "";
  const base = a0.replace(/\\\\/g, "/").split("/").pop();
  if (NAMES.includes(base)) fs.appendFileSync(process.env.ATD_SPAWN_LOG, JSON.stringify({ cmd: String(cmd), script: base }) + "\\n");
  if (base === "select-tests.sh") return { status: 0, stdout: String(opts.cwd).replace(/\\\\/g, "/") + "/tests/a.sh\\n", stderr: "" };
  return real.apply(this, arguments);
};
const cli = process.argv[2];
process.argv = [process.argv[0], cli].concat(process.argv.slice(3));
require(cli);
`;

// auditSpawns(bashEnv) -> {status, out, spawns}: one --dry-run delta audit (so it starts select-tests.sh, answered by
// the driver) of a fixture whose run-all reports one FAIL (so it re-runs a file and judges heavy rows);
// spawns = [{cmd, script}] for the SCRIPTS.
function auditSpawns(bashEnv) {
  const f = D.deltaRepo({ "tests/a.sh": "#!/usr/bin/env bash\nexit 1\n" });
  const work = S.tmpDir("bash-path");
  const driver = path.join(work, "driver.js");
  const log = path.join(work, "spawns.jsonl");
  fs.writeFileSync(driver, DRIVER);
  fs.writeFileSync(log, "");
  const env = Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: f.cache, HOME: f.home, ATD_SPAWN_LOG: log,
    GIT_CEILING_DIRECTORIES: path.dirname(f.repo) });
  for (const k of ["AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH", "CLAUDE_CODE_SESSION_ID", "TEST_COMPUTE_NODE"]) delete env[k];
  if (bashEnv) env.AGENTS_BASH_PATH = bashEnv;
  const r = spawnSync(process.execPath, [driver, S.CLI, "--node", "local", "--dry-run"],
    { cwd: f.repo, env, encoding: "utf8", timeout: 100000 });
  const spawns = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}${r.error || ""}`, spawns };
}

function assertAllThrough(r, want) {
  const ctx = `${JSON.stringify(r.spawns)}\n${r.out}`;
  assert.equal(r.status, 0, ctx);
  for (const s of SCRIPTS) assert.ok(r.spawns.some((x) => x.script === s), `${s} was started\n${ctx}`);
  for (const x of r.spawns) assert.equal(x.cmd, want, `${x.script} was started with ${want}\n${ctx}`);
}

caseBegin("agents-bash-path-reaches-every-audit-bash", "bin/lib/audit-test-debt/audit.js");
test("audit: with AGENTS_BASH_PATH set, run-all.sh, select-tests.sh, heavy.sh and local-run-file.sh all start with that bash", () => {
  const bash = realBash();
  assert.ok(path.isAbsolute(bash) && fs.existsSync(bash), `fixture bash: ${bash}`);
  assertAllThrough(auditSpawns(bash), bash);
});
caseEnd();

caseBegin("no-agents-bash-path-keeps-plain-bash", "bin/lib/audit-test-debt/audit.js");
test("audit: without AGENTS_BASH_PATH, the four scripts still start with \"bash\"", () => {
  assertAllThrough(auditSpawns(null), "bash");
});
caseEnd();

// absGit() — git by absolute path, so a recorder still runs while PATH is emptied around audit().
function absGit() {
  const exec = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
  const cand = path.join(exec, WIN ? "git.exe" : "git");
  return fs.existsSync(cand) ? cand : spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
}
// Assumed interface (detail plan: audit takes `git`, default the module's git, and hands it to auditedHead,
// ensureIdentity, prepare, publishAudit, prsFor and judgeLong). PATH is emptied while audit() runs, so a git
// call that bypasses the injected runner cannot start and the run fails.
caseBegin("audit-injected-git-reaches-every-git-call", "bin/lib/audit-test-debt/audit.js");
test("audit: an injected git runs fetch, rev-parse, var, ls-tree, log and push of one published run", () => {
  const big = require(path.join(S.ROOT, "hooks", "lib", "size-limits.js")).LIMITS.code.hard + 5;
  const f = S.auditedRepo({ "tests/big.sh": Array.from({ length: big }, (_, i) => `echo ${i}`).join("\n") + "\n" });
  const savedEnv = Object.assign({}, process.env);
  const gitBin = absGit();
  const calls = [];
  const rec = (args, opts = {}) => {
    calls.push(args.slice());
    const r = spawnSync(gitBin, args, { cwd: opts.cwd, env: Object.assign({}, savedEnv, opts.env), encoding: "utf8", timeout: 60000 });
    return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || String(r.error || "") };
  };
  const tan = { runFile: () => assert.fail("nothing failed, so nothing is re-run"),
    runSuite: (req) => (req.args.includes("--print-plan")
      ? { status: 0, stderr: "", stdout: `plan\t1\t1\t${req.cwd}/tests/a.sh\tTL2\n` }
      : { status: 0, stderr: "", stdout: `PASS: ${req.cwd}/tests/a.sh\nResults: 1 passed, 0 failed\n` }) };
  const forge = { openPullRequestForBranch: () => null, createPullRequest: () => ({ number: 1, url: "https://example.invalid/pr/1" }) };
  const p = S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
  const lines = [];
  let code;
  process.env.RUN_ALL_CACHE_DIR = f.cache;
  process.env.PATH = "";
  try {
    code = S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: p, dryRun: false, fileTimeout: 30, tan,
      forgeOf: () => forge, out: (l) => lines.push(l), git: rec, launchEnv: Object.assign({}, process.env) });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
  }
  const ctx = `${lines.join("\n")}\n${calls.map((a) => a.join(" ")).join("\n")}`;
  assert.equal(code, 0, ctx);
  const saw = (pred, what) => assert.ok(calls.some(pred), `${what} went through the injected git\n${ctx}`);
  saw((a) => a[0] === "fetch", "fetch (auditedHead / prepare)");
  saw((a) => a[0] === "rev-parse" && a.includes("refs/remotes/origin/HEAD^{commit}"), "rev-parse of origin/HEAD (auditedHead)");
  saw((a) => a[0] === "worktree" && a[1] === "add", "worktree add (prepare)");
  saw((a) => a[0] === "ls-tree", "ls-tree (judgeLong)");
  saw((a) => a[0] === "log" && a.includes("--first-parent"), "log --first-parent (prsFor)");
  saw((a) => a[0] === "var", "var (ensureIdentity)");
  saw((a) => a[0] === "push", "push (publishAudit)");
});
caseEnd();

// #3228 p3-3: a failing run-all --print-plan names its stderr tail (at most 10 lines and 1500 characters, the
// checkout and state root redacted) in the thrown error. planFailure(stderrOf) -> {msg, p}: one audit() whose
// fake run-all prints stderrOf(req, p) and exits 5 on --print-plan; msg is the thrown message ("" when none).
function planFailure(stderrOf) {
  const f = S.auditedRepo();
  const p = S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
  const tan = { runFile: () => assert.fail("no file is re-run"),
    runSuite: (req) => (req.args.includes("--print-plan")
      ? { status: 5, stdout: "", stderr: stderrOf(req, p) }
      : assert.fail("the run must stop at the failed plan listing")) };
  const forge = { openPullRequestForBranch: () => null, createPullRequest: () => assert.fail("nothing is published") };
  const saved = process.env.RUN_ALL_CACHE_DIR;
  process.env.RUN_ALL_CACHE_DIR = f.cache;
  let msg = "";
  try {
    S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: p, dryRun: true, fileTimeout: 30, force: true, tan,
      forgeOf: () => forge, out: () => {}, launchEnv: Object.assign({}, process.env) });
  } catch (e) {
    msg = String(e && e.message);
  } finally {
    if (saved === undefined) delete process.env.RUN_ALL_CACHE_DIR; else process.env.RUN_ALL_CACHE_DIR = saved;
  }
  return { msg, p };
}
const TAIL_RE = /run-all --print-plan exited 5; stderr tail: ([\s\S]*)$/;

caseBegin("print-plan-failure-names-stderr-tail", "bin/lib/audit-test-debt/audit.js");
test("3228 p3-3 audit: run-all --print-plan exiting 5 throws with its stderr tail", () => {
  const { msg } = planFailure(() => "bash: tests/run-all.sh: line 12: registry: unbound variable\n");
  const m = TAIL_RE.exec(msg);
  assert.ok(m, `no stderr tail in: ${msg}`);
  assert.match(m[1], /registry: unbound variable/);
});
test("3228 p3-3 audit: the stderr tail keeps the last 10 lines only", () => {
  const lines = Array.from({ length: 15 }, (_, i) => `ERR-LINE-${String(i).padStart(2, "0")}`);
  const { msg } = planFailure(() => lines.join("\n") + "\n");
  const m = TAIL_RE.exec(msg);
  assert.ok(m, `no stderr tail in: ${msg}`);
  for (let i = 5; i < 15; i++) assert.ok(m[1].includes(lines[i]), `${lines[i]} missing from the tail: ${m[1]}`);
  for (let i = 0; i < 5; i++) assert.ok(!m[1].includes(lines[i]), `${lines[i]} is older than the last 10 lines: ${m[1]}`);
});
test("3228 p3-3 audit: the stderr tail is at most 1500 characters and keeps the end", () => {
  const lines = Array.from({ length: 8 }, (_, i) => `L${i} ${"y".repeat(600)}`);
  lines.push("FINAL-STDERR-LINE");
  const { msg } = planFailure(() => lines.join("\n"));
  const m = TAIL_RE.exec(msg);
  assert.ok(m, `no stderr tail in: ${msg.slice(0, 300)}`);
  assert.ok(m[1].length <= 1500, `tail is ${m[1].length} characters`);
  assert.ok(m[1].includes("FINAL-STDERR-LINE"), "the tail lost its last line");
});
test("3228 p3-3 audit: the checkout and state root paths in the stderr tail are redacted", () => {
  const { msg, p } = planFailure((req, paths) => [
    `cannot open ${req.cwd}/tests/run-all.sh`,
    `cache at ${paths.root.replace(/\\/g, "/")}/durations`,
    `win form ${paths.checkout}\\tests`,
  ].join("\n"));
  const m = TAIL_RE.exec(msg);
  assert.ok(m, `no stderr tail in: ${msg}`);
  for (const d of [p.checkout, p.checkout.replace(/\\/g, "/"), p.root, p.root.replace(/\\/g, "/")]) {
    assert.ok(!m[1].includes(d), `unredacted path ${d} in: ${m[1]}`);
  }
  assert.ok(m[1].includes("<dir>"), `no redaction mark: ${m[1]}`);
});
test("3228 p3-3 audit: an empty stderr leaves the message unchanged (no tail clause)", () => {
  const { msg } = planFailure(() => "");
  assert.strictEqual(msg, "the plan listing failed: run-all --print-plan exited 5");
});
caseEnd();

// #3228 p3-3 end to end: bin/nightly-jobs runs the real bin/audit-test-debt (a job wrapper cds into the fixture
// repo) whose run-all prints 15 long stderr lines plus its cwd and exits 5 on --print-plan; the runner's
// nightly-jobs.jsonl row must carry the redacted, capped tail in stderr_tail.
const PLAN_FAIL_RUN_ALL = "#!/usr/bin/env bash\nif [ \"${1:-}\" = \"--print-plan\" ]; then\n" +
  "  for i in $(seq -w 0 14); do echo \"ERR-LINE-$i $(printf 'z%.0s' $(seq 1 200))\" >&2; done\n" +
  "  echo \"CWD-LINE $(cygpath -m \"$PWD\" 2>/dev/null || echo \"$PWD\")\" >&2\n  exit 5\nfi\nexit 0\n";
caseBegin("nightly-row-carries-print-plan-stderr-tail", "bin/lib/audit-test-debt/audit.js");
test("3228 p3-3 nightly: the audit-test-debt row's stderr_tail holds the redacted tail (10 lines, 1500 chars)", () => {
  const f = S.auditedRepo({ "tests/run-all.sh": PLAN_FAIL_RUN_ALL });
  const work = S.tmpDir("nightly-tail");
  const wrapper = path.join(work, "atd-job.js");
  fs.writeFileSync(wrapper, `process.chdir(${JSON.stringify(f.repo)});\nprocess.argv = [process.argv[0], ${JSON.stringify(S.CLI)},`
    + ` "--node", "local", "--dry-run"];\nrequire(${JSON.stringify(S.CLI)});\n`);
  const jobs = path.join(work, "jobs.json");
  fs.writeFileSync(jobs, JSON.stringify([{ name: "audit-test-debt", bin: wrapper }]));
  const state = path.join(work, "agents-state");
  const env = Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: f.cache, HOME: f.home, AGENTS_STATE_DIR: state,
    GIT_CEILING_DIRECTORIES: path.dirname(f.repo), WORKFLOW_STATE_DIR: path.join(work, "wf"), WORKFLOW_PLANS_DIR: path.join(work, "plans") });
  for (const k of ["AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH", "CLAUDE_CODE_SESSION_ID", "TEST_COMPUTE_NODE"]) delete env[k];
  const r = spawnSync(process.execPath, [path.join(S.ROOT, "bin", "nightly-jobs"), "--jobs", jobs, "--bash", realBash()],
    { cwd: work, env, encoding: "utf8", timeout: 120000 });
  const log = path.join(state, "logs", "nightly-jobs.jsonl");
  assert.ok(fs.existsSync(log), `no nightly-jobs.jsonl; runner stderr: ${String(r.stderr).slice(-800)}`);
  const row = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).pop();
  assert.equal(row.name, "audit-test-debt");
  assert.notEqual(row.exit_code, 0, "the failed plan listing must fail the job");
  const m = TAIL_RE.exec(row.stderr_tail);
  assert.ok(m, `no stderr tail in stderr_tail: ${row.stderr_tail.slice(-600)}`);
  assert.ok(m[1].length <= 1500, `tail is ${m[1].length} characters`);
  assert.ok(m[1].split(/\r?\n/).length <= 10, `tail has ${m[1].split(/\r?\n/).length} lines`);
  assert.match(m[1], /CWD-LINE <dir>/, `the last line (redacted cwd) is missing: ${m[1].slice(-300)}`);
  for (let i = 0; i < 5; i++) assert.ok(!m[1].includes(`ERR-LINE-0${i}`), `ERR-LINE-0${i} is older than the last 10 lines`);
  for (const d of [f.repo, f.cache]) for (const v of [d, d.replace(/\\/g, "/")]) assert.ok(!row.stderr_tail.includes(v), `unredacted ${v}`);
});
caseEnd();

// C5 / detail plan: bashPath(env) answers AGENTS_BASH_PATH only when it is a non-empty absolute path, else "bash".
caseBegin("bash-path-answers-only-an-absolute-override", "bin/lib/bash-path.js");
test("bashPath: unset, empty and bare-name values answer \"bash\"; an absolute path answers itself (table)", () => {
  const { bashPath } = require(path.join(S.ROOT, "bin", "lib", "bash-path.js"));
  const abs = WIN ? "C:\\Program Files\\Git\\bin\\bash.exe" : "/usr/bin/bash";
  const rows = [[{}, "bash"], [{ AGENTS_BASH_PATH: "" }, "bash"], [{ AGENTS_BASH_PATH: "bash.exe" }, "bash"],
    [{ AGENTS_BASH_PATH: abs }, abs]];
  for (const [env, want] of rows) assert.equal(bashPath(env), want, JSON.stringify(env));
});
caseEnd();

require("./feature-2488-audit-test-debt/audit-generation");
