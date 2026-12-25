"use strict";
// bin/lib/review-baseline/git.js — git plumbing for the review baseline, run against the common git dir.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { toNativeOrNull } = require("../../../hooks/lib/path-normalize");

const toWindowsPath = (p) => toNativeOrNull(p) || p;

class BaselineError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "BaselineError";
    this.kind = kind;
  }
}

const IDENTITY = {
  GIT_AUTHOR_NAME: "review-baseline",
  GIT_AUTHOR_EMAIL: "review-baseline@invalid",
  GIT_COMMITTER_NAME: "review-baseline",
  GIT_COMMITTER_EMAIL: "review-baseline@invalid",
};

function run(args, opts = {}) {
  const r = spawnSync("git", args, {
    cwd: opts.cwd ? toWindowsPath(opts.cwd) : undefined,
    input: opts.input,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: Object.assign({}, process.env, IDENTITY, opts.env || {}),
    windowsHide: true,
  });
  return { status: r.error ? -1 : r.status, out: r.stdout || "", err: (r.stderr || "") + (r.error ? String(r.error.message) : "") };
}

// openRepo(cwd) -> {gitDir, git(args, opts)} for the common git dir shared by every worktree.
function openRepo(cwd) {
  const dir = toWindowsPath(cwd || process.cwd());
  const r = run(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir });
  const gitDir = r.status === 0 ? r.out.trim() : "";
  if (!gitDir) throw new BaselineError("repo", `review-baseline: no git repository at ${dir}: ${r.err.trim()}; rerun with the root of the repository under review`);
  const native = toWindowsPath(gitDir);
  return {
    gitDir: native,
    git: (args, opts = {}) => run(["--git-dir=" + native].concat(args), Object.assign({ cwd: dir }, opts)),
  };
}

function withTempIndex(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-baseline-"));
  try {
    return fn({ GIT_INDEX_FILE: path.join(dir, "index") });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { BaselineError, openRepo, withTempIndex, toWindowsPath, run };
