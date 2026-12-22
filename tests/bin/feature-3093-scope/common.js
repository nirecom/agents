"use strict";
// Tests: bin/workflow/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, fixture, scope:issue-specific
// Shared fixture repo and CLI driver for the feature-3093-scope fragments. Every case builds
// its own tmp repo, commits the base, applies the change to the working tree, and asks the
// real test-diff-scope CLI for one row per test path.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

const REPO = path.resolve(__dirname, "..", "..", "..");
const CLI = path.join(REPO, "bin", "workflow", "test-diff-scope");
const SCOPES = ["outside", "inside", "undeterminable"];
const UNRELATED = { "other/unrelated.txt": "changed\n" };

// The node implicit profile (bin/lib/test-wrappers/node.js, package.json) exists in every fixture.
const PROFILE = {
  "bin/lib/test-wrappers/node.js": "\"use strict\";\nmodule.exports = {};\n",
  "package.json": "{}\n",
  "other/unrelated.txt": "base\n",
  "lib/target.js": "module.exports = 1;\n",
  "lib/target.sh": "echo target\n",
};

const made = [];
process.on("exit", () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const tmpDir = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
};

function git(dir, args) {
  const done = spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test",
    "-c", "commit.gpgsign=false", "-C", dir, ...args], { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${done.stderr || done.error}`);
  return done.stdout.trim();
}

// writeFiles(dir, files): body null deletes the file (a branch-side deletion).
function writeFiles(dir, files) {
  for (const [rel, body] of Object.entries(files || {})) {
    const file = path.join(dir, rel);
    if (body === null) {
      fs.rmSync(file, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
}

// makeRepo(base) → { dir, base }: a committed fixture repo whose HEAD is the merge base.
function makeRepo(base) {
  const dir = tmpDir("rtb-scope-");
  gitInit(dir);
  writeFiles(dir, { ...PROFILE, ...base });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  return { dir, base: git(dir, ["rev-parse", "HEAD"]) };
}

function runCli(args) {
  if (!fs.existsSync(CLI)) throw new Error("not implemented: bin/workflow/test-diff-scope is missing");
  const head = fs.readFileSync(CLI, "utf8").split("\n", 1)[0];
  const cmd = /node/.test(head) ? process.execPath : "bash";
  return spawnSync(cmd, [CLI, ...args], { encoding: "utf8", cwd: os.tmpdir(), timeout: 120000 });
}

// scopeRows(dir, base, paths) → Map path → { scope, digest, reason, fields }.
function scopeRows(dir, base, paths) {
  const list = path.join(tmpDir("rtb-scope-paths-"), "paths.txt");
  fs.writeFileSync(list, paths.join("\n") + "\n");
  const done = runCli(["--repo", dir, "--base", base, "--paths-file", list]);
  assert.equal(done.status, 0, `test-diff-scope exit ${done.status}: ${done.stderr}`);
  const rows = new Map();
  for (const line of done.stdout.split(/\r?\n/).filter(Boolean)) {
    const fields = line.split("\t");
    assert.ok(!rows.has(fields[0]), `test-diff-scope emits one row per path; ${fields[0]} repeats`);
    rows.set(fields[0], { scope: fields[1], digest: fields[2], reason: fields.slice(3).join("\t"), fields });
  }
  return rows;
}

function scopeOf(dir, base, testPath) {
  const row = scopeRows(dir, base, [testPath]).get(testPath);
  if (!row) throw new Error(`no output row for ${testPath}`);
  return row;
}

// checkCase({name, base, change, test, want, reason, line}): the table-driven assertion.
function checkCase(c) {
  const { dir, base } = makeRepo(c.base);
  writeFiles(dir, c.change || UNRELATED);
  const row = scopeOf(dir, base, c.test);
  assert.equal(row.scope, c.want, `${c.name}: scope ${row.scope} (reason: ${row.reason})`);
  if (c.reason) assert.match(row.reason, c.reason, `${c.name}: reason names the construct`);
  if (c.line) assert.match(row.reason, new RegExp(`\\b${c.line}\\b`), `${c.name}: reason names line ${c.line}`);
  return { dir, base, row };
}

// depsOf(files, testRel): the trace run in-process over a bare tmp tree, with no git and no CLI process.
function depsOf(files, testRel) {
  const { traceDeps } = require(path.join(REPO, "bin", "workflow", "lib", "test-diff-scope", "trace-deps"));
  const dir = tmpDir("rtb-scope-trace-");
  writeFiles(dir, files);
  const state = { baseFiles: new Set(Object.keys(files)), baseDirs: new Set() };
  return [...traceDeps(dir, state, testRel, Date.now() + 30000).deps].sort();
}

module.exports = {
  REPO, CLI, SCOPES, UNRELATED, git, writeFiles, makeRepo, runCli, scopeRows, scopeOf, checkCase, depsOf,
};
