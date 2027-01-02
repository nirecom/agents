"use strict";
// Private helpers of tests/bin/feature-2488-audit-test-debt{,-*}.js: fixture repos, an injected git
// runner that records its calls, ledger entry builders, and a lazy loader for the modules under
// test (each case requires its module inside the test, so a missing module fails only that case).
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");

// Without a run id bin/audit-test-debt ends by reading the real OS timers and may start a real reconcile (#3383).
// Every env these tests hand it derives from process.env, so the id is set here once.
process.env.CRON_JOBS_RUN_ID = process.env.CRON_JOBS_RUN_ID || "fixture-run";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const lib = (name) => require(path.join(ROOT, "bin", "lib", "audit-test-debt", `${name}.js`));
const CLI = path.join(ROOT, "bin", "audit-test-debt");

const made = [];
function tmpDir(label) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `atd-${label}-`)));
  made.push(d);
  return d;
}
function cleanup() {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
}

const IDENT = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false"];

// realGit(args, {cwd}) -> {status, stdout, stderr}: the git runner the modules take as `git`.
function realGit(args, opts = {}) {
  const r = spawnSync("git", IDENT.concat(args), { cwd: opts.cwd, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || String(r.error || "") };
}
// gitRecorder() — realGit that also keeps every argv it was given in `.calls`.
function gitRecorder() {
  const calls = [];
  const fn = (args, opts = {}) => { calls.push({ args: args.slice(), cwd: opts.cwd }); return realGit(args, opts); };
  fn.calls = calls;
  return fn;
}
// sh(cwd, ...args) — git for fixture setup; throws on failure, answers trimmed stdout.
function sh(cwd, ...args) {
  const r = realGit(args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr}`);
  return r.stdout.trim();
}

function newRepo(label) {
  const dir = tmpDir(label);
  gitInit(dir);
  sh(dir, "checkout", "-q", "-b", "main");
  return dir;
}
// commit(dir, files, message) — writes {rel: content} (null deletes) and commits; answers the full SHA.
function commit(dir, files, message) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    if (content === null) { fs.rmSync(abs, { force: true }); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "--allow-empty", "-m", message);
  return sh(dir, "rev-parse", "HEAD");
}
const lines = (n) => Array.from({ length: n }, (_, i) => `echo ${i}`).join("\n") + "\n";

const RUN_ALL_STUB = "#!/usr/bin/env bash\n" +
  "if [ \"${1:-}\" = \"--print-plan\" ]; then printf 'plan\\t1\\t1\\ttests/a.sh\\tTL2\\n'; exit 0; fi\n" +
  "echo \"FAIL: tests/a.sh (exit 1)\"\necho \"Results: 0 passed, 1 failed\"\nexit 1\n";
const FAILING = "#!/usr/bin/env bash\necho \"failing at $0 in $PWD\"\nexit 1\n";
// auditedRepo(files) — an audited repo pushed to a bare origin (default branch main); its run-all.sh is a
// stub that reports one FAIL. files ({rel: content}) are added to the initial commit.
function auditedRepo(files = {}) {
  const bare = path.join(tmpDir("cli-origin"), "o.git");
  sh(path.dirname(bare), "init", "-q", "--bare", bare);
  sh(bare, "config", "core.hooksPath", "/dev/null");
  const repo = newRepo("cli-repo");
  commit(repo, Object.assign({ "tests/run-all.sh": RUN_ALL_STUB, "tests/a.sh": FAILING,
    "tests/test-debt-ledger.tsv": "# test-debt-ledger v1\n" }, files), "init");
  sh(repo, "remote", "add", "origin", bare);
  sh(repo, "push", "-q", "-u", "origin", "main");
  sh(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  sh(repo, "remote", "set-head", "origin", "main");
  return { repo, cache: tmpDir("cli-cache"), home: tmpDir("cli-home"), bare };
}
const short = (sha) => sha.slice(0, 12);

// entry(over) — one ledger row as an object; the keys are the ledger columns.
function entry(over = {}) {
  return Object.assign({ kind: "xfail", node: "local", path: "tests/a.sh", case: "(file)", state: "pinned",
    range: "baseline", prs: "-", group: "-", flaky: 0, value: "-" }, over);
}
const keyOf = (e) => [e.kind, e.node, e.path, e.case].join("\t");
const find = (entries, p, c = "(file)") => (entries || []).find((e) => e.path === p && e.case === c);

// resDir(files) — a re-run result directory holding cases.tsv / fail-details.tsv rows (arrays of
// TAB-joined fields); a key set to null leaves that file out.
function resDir(label, { cases = null, details = null } = {}) {
  const d = tmpDir(label);
  if (cases) fs.writeFileSync(path.join(d, "cases.tsv"), cases.map((r) => r.join("\t") + "\n").join(""));
  if (details) fs.writeFileSync(path.join(d, "fail-details.tsv"), details.map((r) => r.join("\t") + "\n").join(""));
  return d;
}

module.exports = { ROOT, CLI, lib, tmpDir, cleanup, realGit, gitRecorder, sh, newRepo, commit, lines, short,
  entry, keyOf, find, resDir, auditedRepo };
