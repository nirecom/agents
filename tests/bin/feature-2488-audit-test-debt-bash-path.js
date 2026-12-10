"use strict";
// Tests: bin/lib/bash-path.js, bin/lib/audit-test-debt/audit.js, bin/lib/test-compute-node/local.js
// Tags: TL2, scope:issue-specific, audit-test-debt, test-debt, bash-path, git-bash, nightly-jobs, pwsh-not-required
// #2488: every bash the audit starts (tests/run-all.sh, heavy.sh, local-run-file.sh) is AGENTS_BASH_PATH when it
// is set, else "bash". A driver child patches child_process.spawnSync before it loads bin/audit-test-debt and logs
// the command each of the three scripts was started with (node cannot spawn a .sh/.cmd shim on win32).
// TL3 gap: a real Task Scheduler / launchd run (System32-first PATH, bash = WSL) is not run here; the detail
// plan's Steps 9 and 10 check it on a real host.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const S = require("./feature-2488-audit-test-debt/_shared");

const restore = isolate();
after(() => { restore(); S.cleanup(); });

const WIN = process.platform === "win32";
const SCRIPTS = ["run-all.sh", "heavy.sh", "local-run-file.sh"];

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
cp.spawnSync = function (cmd, args) {
  const a0 = Array.isArray(args) && args.length ? String(args[0]) : "";
  const base = a0.replace(/\\\\/g, "/").split("/").pop();
  if (NAMES.includes(base)) fs.appendFileSync(process.env.ATD_SPAWN_LOG, JSON.stringify({ cmd: String(cmd), script: base }) + "\\n");
  return real.apply(this, arguments);
};
const cli = process.argv[2];
process.argv = [process.argv[0], cli].concat(process.argv.slice(3));
require(cli);
`;

// auditSpawns(bashEnv) -> {status, out, spawns}: one --dry-run audit of a fixture whose run-all reports one FAIL
// (so it re-runs a file and judges heavy rows); spawns = [{cmd, script}] for the three bash scripts.
function auditSpawns(bashEnv) {
  const f = S.auditedRepo();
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
test("audit: with AGENTS_BASH_PATH set, run-all.sh, heavy.sh and local-run-file.sh all start with that bash", () => {
  const bash = realBash();
  assert.ok(path.isAbsolute(bash) && fs.existsSync(bash), `fixture bash: ${bash}`);
  assertAllThrough(auditSpawns(bash), bash);
});
caseEnd();

caseBegin("no-agents-bash-path-keeps-plain-bash", "bin/lib/audit-test-debt/audit.js");
test("audit: without AGENTS_BASH_PATH, the three scripts still start with \"bash\"", () => {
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
      forgeOf: () => forge, out: (l) => lines.push(l), git: rec });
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
