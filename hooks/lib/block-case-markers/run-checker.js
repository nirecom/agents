"use strict";
// One run of a gate CLI for hooks/block-case-markers.js. Every CLI shares one output shape
// (HIGH: / WARN: ... code=) and one call form: `--rel <rel> [--head <head-copy> | --source-pool
// worktree] <tmpFile>` from the repo root. Design: docs/architecture/claude-code/case-marker-gate.md.

const path = require("path");
const { spawnSync } = require("child_process");
const { MOVE_SOURCE_GUIDANCE_EDIT } = require("../test-gates/move-source-pool/guidance");

const CHECK_TIMEOUT_MS = 8000;
// The CLIs that judge a new file (no head copy) against the working tree's move sources (#3207).
const SOURCE_POOL_CLIS = new Set(["check-test-language-match.sh", "check-case-markers.sh", "check-self-impl.sh", "check-prose-read.sh"]);

function shellPath(p) {
  return p.split(path.sep).join("/");
}

// checkerArgs — the arguments after the CLI path.
function checkerArgs({ cli, rel, tmpFile, headCopy }) {
  const args = ["--rel", rel];
  if (headCopy) args.push("--head", shellPath(headCopy));
  else if (SOURCE_POOL_CLIS.has(path.basename(cli))) args.push("--source-pool", "worktree");
  args.push(shellPath(tmpFile));
  return args;
}

// runChecker — {high, warn} lines of one CLI run. HIGH lines count only with rc 1; WARN lines
// count at any exit. A spawn error, a timeout or no stdout yields nothing (fail-open). Lines
// name rel; a leftover temp path is rewritten anyway.
function runChecker({ cli, rel, tmpFile, headCopy, top }) {
  const args = [shellPath(cli), ...checkerArgs({ cli, rel, tmpFile, headCopy })];
  const r = spawnSync("bash", args, { cwd: top, encoding: "utf8", timeout: CHECK_TIMEOUT_MS, windowsHide: true });
  if (r.error || typeof r.stdout !== "string") return { high: [], warn: [] };
  const temps = [tmpFile, headCopy].filter(Boolean);
  const lines = r.stdout.split(/\r?\n/).map((l) => temps.reduce((s, t) => s.split(shellPath(t)).join(rel).split(t).join(rel), l));
  return {
    high: r.status === 1 ? lines.filter((l) => /^HIGH: .* code=/.test(l)) : [],
    warn: lines.filter((l) => /^WARN: .* code=/.test(l)),
  };
}

module.exports = { runChecker, checkerArgs, shellPath, CHECK_TIMEOUT_MS, MOVE_SOURCE_GUIDANCE_EDIT };
