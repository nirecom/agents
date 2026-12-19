#!/usr/bin/env node
"use strict";
// check-prose-read: tests that read a prompt or docs .md as text or count its lines (#1452; the
// verdict lives in hooks/lib/test-gates/prose-read.js).
//   check-prose-read.sh [--rel <rel>] [--head <path> | --source-pool worktree] <file1> [file2 ...]
//   check-prose-read.sh --scan [--root <dir>]
// --head judges only the findings beyond the head copy; --source-pool worktree subtracts the
// working tree's move sources (#3207); --scan judges every tests/ file of the checkout.
// Exit 0 no HIGH, 1 a HIGH, 2 a usage error or a missing file.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const R = require("../../hooks/lib/test-gates/registry");
const G = require("../../hooks/lib/test-gates/git-blobs");
const PR = require("../../hooks/lib/test-gates/prose-read");
const T = require("../../hooks/lib/test-gates/prose-read/targets");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { judgeWithWorktreePool, subtractProseRead } = require("../../hooks/lib/test-gates/move-source-pool");

const ME = "check-prose-read.sh";
const USAGE = `Usage: ${ME} [--rel <rel>] [--head <path> | --source-pool worktree] <file1> [file2 ...] | --scan [--root <dir>]`;
const VALUED = { "--rel": "rel", "--head": "head", "--source-pool": "sourcePool", "--root": "root" };

// parse(argv) -> { rel, head, sourcePool, root, scan, files } or a usage error message.
function parse(argv) {
  const o = { rel: "", head: "", sourcePool: "", root: "", scan: false, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--scan") o.scan = true;
    else if (VALUED[a]) {
      if (i + 1 >= argv.length || !argv[i + 1]) return `${ME}: ${a} needs a value`;
      o[VALUED[a]] = argv[i + 1];
      i += 1;
    } else o.files.push(a);
  }
  if (o.scan) return o.files.length > 0 ? `${ME}: --scan takes no file` : o;
  if (o.files.length === 0) return USAGE;
  if (o.files.length !== 1 && (o.rel || o.head || o.sourcePool)) return `${ME}: --rel, --head and --source-pool take exactly one file`;
  if (o.sourcePool && o.sourcePool !== "worktree") return `${ME}: --source-pool takes only worktree: ${o.sourcePool}`;
  if (o.sourcePool && o.head) return `${ME}: --source-pool and --head exclude each other`;
  return o;
}

const isFile = (abs) => {
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
};

function judgeOne(o, abs, cwd, env) {
  const rel = o.rel || o.files[0];
  if (!o.sourcePool) return PR.judge(abs, rel);
  return judgeWithWorktreePool({
    env,
    locate: () => {
      const root = G.toplevel(cwd, env) || cwd;
      return { root, rel: o.rel || path.relative(toWindowsPath(String(root)), abs).replace(/\\/g, "/") };
    },
    judge: (other, pool, poolRel) => (other
      ? subtractProseRead(PR.judge(other.abs, other.rel), pool, other.rel)
      : subtractProseRead(PR.judge(abs, rel), pool, poolRel)),
    violated: (x) => x.high,
  });
}

// scan(root, write) -> whether a HIGH was found: every tracked or untracked, not ignored tests/ file in range.
function scan(root, write, err) {
  const r = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "tests/"], { cwd: root, encoding: "utf8", windowsHide: true });
  if (r.error || r.status !== 0) {
    err(`${ME}: git ls-files failed in ${root}`);
    return null;
  }
  let high = false;
  for (const rel of [...new Set(r.stdout.split("\0").filter(Boolean))].sort()) {
    const abs = path.join(root, ...rel.split("/"));
    if (!T.inRange(rel) || !isFile(abs)) continue;
    const found = PR.findingsOf(abs, rel);
    if (found === null) {
      const tails = T.literalTails(fs.readFileSync(abs, "utf8"));
      if (tails.length > 0) write(`WARN: ${rel}: names ${tails.join(", ")} in a language the check does not judge code=PROSE_READ_LANGUAGE_UNJUDGED`);
      continue;
    }
    const j = PR.report(rel, found);
    for (const l of j.lines) write(l.text);
    if (j.high) high = true;
  }
  return high;
}

function main({ argv, cwd, env, stdout, stderr }) {
  const err = (l) => stderr.write(`${l}\n`);
  const write = (l) => stdout.write(`${l}\n`);
  const o = parse(argv);
  if (typeof o === "string") {
    err(o);
    return 2;
  }
  if (o.scan) {
    const root = toWindowsPath(o.root || G.toplevel(cwd, env) || cwd);
    const high = scan(root, write, err);
    return high === null ? 2 : high ? 1 : 0;
  }
  const head = o.head ? path.resolve(toWindowsPath(cwd), toWindowsPath(o.head)) : null;
  if (head && !isFile(head)) {
    err(`${ME}: head file not found: ${o.head}`);
    return 2;
  }
  let high = false;
  for (const file of o.files) {
    const abs = path.resolve(toWindowsPath(cwd), toWindowsPath(file));
    if (!isFile(abs)) {
      err(`${ME}: file not found: ${file}`);
      return 2;
    }
    const j = head ? PR.judge(abs, o.rel || file, { head }) : o.files.length === 1 ? judgeOne(o, abs, cwd, env) : PR.judge(abs, file);
    for (const l of j.lines) write(l.text);
    if (j.high) high = true;
  }
  return high ? 1 : 0;
}

function run({ argv = [], cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  return R.withEnv(env, () => main({ argv, cwd, env, stdout, stderr }));
}

if (require.main === module) process.exitCode = run({ argv: process.argv.slice(2) });

module.exports = { run };
