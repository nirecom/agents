#!/usr/bin/env node
"use strict";
// check-case-markers: case-marker placement in test files that cover several Tests: paths
// (#2507 D7; the verdict lives in hooks/lib/test-gates/case-markers.js).
//   check-case-markers.sh [--rel <rel>] [--source-pool worktree] <file1> [file2 ...]
// --source-pool worktree judges one new file against the working tree's move sources (#3207).
// Exit 0 no HIGH, 1 a HIGH / no file / a missing file, 2 a reader unavailable, a bad --rel or
// a bad --source-pool.

const fs = require("fs");
const path = require("path");
const R = require("../../hooks/lib/test-gates/registry");
const G = require("../../hooks/lib/test-gates/git-blobs");
const { judge } = require("../../hooks/lib/test-gates/case-markers");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { judgeWithWorktreePool, subtractCaseMarkers } = require("../../hooks/lib/test-gates/move-source-pool");

const ME = "check-case-markers.sh";

// parse(argv, err) -> { rel, sourcePool, files } or an exit code.
function parse(argv, err) {
  const o = { rel: "", sourcePool: "", files: [] };
  let i = 0;
  while (argv[i] === "--rel" || argv[i] === "--source-pool") {
    const a = argv[i];
    if (i + 1 >= argv.length || !argv[i + 1]) {
      err(`${ME}: ${a} needs a value`);
      return 2;
    }
    if (a === "--rel") o.rel = argv[i + 1];
    else o.sourcePool = argv[i + 1];
    i += 2;
  }
  o.files = argv.slice(i);
  if (o.files.length === 0) {
    err(`Usage: ${ME} [--rel <rel>] [--source-pool worktree] <file1> [file2 ...]`);
    return 1;
  }
  if (o.rel && o.files.length !== 1) {
    err(`${ME}: --rel takes exactly one file`);
    return 2;
  }
  if (o.sourcePool && o.sourcePool !== "worktree") {
    err(`${ME}: --source-pool takes only worktree: ${o.sourcePool}`);
    return 2;
  }
  if (o.sourcePool && o.files.length !== 1) {
    err(`${ME}: --source-pool takes exactly one file`);
    return 2;
  }
  return o;
}

function main({ argv, cwd, env, stdout, stderr }) {
  const err = (l) => stderr.write(`${l}\n`);
  const o = parse(argv, err);
  if (typeof o === "number") return o;
  let high = false;
  let readerFailed = false;
  for (const file of o.files) {
    const abs = path.resolve(toWindowsPath(cwd), toWindowsPath(file));
    let isFile = false;
    try {
      isFile = fs.statSync(abs).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      err(`${ME}: file not found: ${file}`);
      return 1;
    }
    const rel = o.rel || file;
    let j;
    if (o.sourcePool) {
      j = judgeWithWorktreePool({
        env,
        locate: () => {
          const root = G.toplevel(cwd, env) || cwd;
          return { root, rel: o.rel || path.relative(toWindowsPath(String(root)), abs).replace(/\\/g, "/") };
        },
        judge: (other, pool, poolRel) => (other
          ? subtractCaseMarkers(judge(other.abs, other.rel), pool, other.rel)
          : subtractCaseMarkers(judge(abs, rel), pool, poolRel)),
        violated: (x) => x.high,
      });
    } else j = judge(abs, rel);
    for (const l of j.lines) (l.err ? stderr : stdout).write(`${l.text}\n`);
    if (j.high) high = true;
    if (j.readerFailed) readerFailed = true;
  }
  if (high) return 1;
  return readerFailed ? 2 : 0;
}

function run({ argv = [], cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  return R.withEnv(env, () => main({ argv, cwd, env, stdout, stderr }));
}

if (require.main === module) process.exitCode = run({ argv: process.argv.slice(2) });

module.exports = { run };
