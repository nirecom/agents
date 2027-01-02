"use strict";
// Early pre-commit run (#3085): the pre-commit body of this checkout in full-report mode, over a
// temporary index that holds every change of the worktree. The real index is only read.
//   run({ worktreeRoot, sessionEnv, deadline }) -> { status, violations, setHash, unconfirmed }
//   status: pass | violations | unconfirmed; violations: [{ name, messages }]; unconfirmed: [text].

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("../limited-child-process");
const { toWindowsPath } = require("../branch-diff");
const { setHash } = require("./fingerprint");
const { openTempIndex } = require("./temp-index");

const MAIN = path.resolve(__dirname, "..", "..", "pre-commit.d", "main.js");
const GIT_TIMEOUT_MS = 60000;
const CLEANUP_RESERVE_MS = 500;
// Inherited values that would point git at another repository or index.
const LOCATION_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_NAMESPACE"];

const unconfirmedResult = (reason) => ({ status: "unconfirmed", violations: [], setHash: setHash([]), unconfirmed: [reason] });

function samePath(a, b) {
  const key = (p) => {
    const resolved = path.resolve(toWindowsPath(p));
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return key(a) === key(b);
}

// runGit(args, opts) — throws on any failure; the message names the command, never its output.
function runGit(args, { cwd, env, deadline }) {
  const timeout = deadline.sliceMs(GIT_TIMEOUT_MS, CLEANUP_RESERVE_MS);
  if (timeout === 0) throw new Error(`no time left for git ${args[0]}`);
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", timeout, maxBuffer: 1 << 20, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed (${r.error ? r.error.code : `rc=${r.status}`})`);
  return r.stdout;
}

function locate(cwd, env, deadline) {
  const out = runGit(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir", "--git-path", "index"], { cwd, env, deadline });
  const [root, gitDir, commonDir, index] = out.split(/\r?\n/).filter(Boolean).map(toWindowsPath);
  if (!index) throw new Error("git rev-parse gave an incomplete answer");
  return { root, gitDir, index, linked: !samePath(gitDir, commonDir) };
}

function readReport(file) {
  try {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    return report && Array.isArray(report.checks) && /^[0-9a-f]{64}$/.test(report.set_hash) ? report : null;
  } catch (_) {
    return null;
  }
}

function resultOf(report, cut) {
  if (!report) return unconfirmedResult(`the pre-commit checks left no readable result${cut}`);
  const violations = report.checks.filter((c) => c.verdict === "block").map(({ name, messages }) => ({ name, messages }));
  const unconfirmed = report.checks.flatMap((c) => c.unconfirmed.map((reason) => (reason.startsWith(`${c.name}:`) ? reason : `${c.name}: ${reason}`)));
  if (!report.complete) unconfirmed.push(`the pre-commit checks did not run to the end${cut}`);
  const status = violations.length > 0 ? "violations" : unconfirmed.length > 0 ? "unconfirmed" : "pass";
  return { status, violations, setHash: report.set_hash, unconfirmed };
}

function runChecks(at, temp, env, deadline) {
  const childEnv = { ...env, GIT_INDEX_FILE: temp.index, ...(at.linked ? { GIT_DIR: at.gitDir } : {}) };
  runGit(["-c", "advice.addEmbeddedRepo=false", "add", "-A"], { cwd: at.root, env: childEnv, deadline });
  const timeout = deadline.sliceMs(Infinity, CLEANUP_RESERVE_MS);
  if (timeout === 0) return unconfirmedResult("no time left for the pre-commit checks");
  const r = spawnSync(process.execPath, [MAIN, "--full-report", temp.report], { cwd: at.root, env: childEnv, timeout, stdio: "ignore", windowsHide: true });
  const cut = r.error && r.error.code === "ETIMEDOUT" ? " (timeout)" : r.status === 0 ? "" : ` (rc=${r.status})`;
  return resultOf(readReport(temp.report), cut);
}

function run({ worktreeRoot, sessionEnv, deadline }) {
  const env = { ...sessionEnv };
  for (const name of LOCATION_ENV) delete env[name];
  let temp = null;
  let result;
  try {
    const at = locate(toWindowsPath(worktreeRoot), env, deadline);
    temp = openTempIndex(at.index);
    result = runChecks(at, temp, env, deadline);
  } catch (e) {
    result = unconfirmedResult(`the early check could not start: ${e.message}`);
  }
  const left = temp && temp.close();
  if (left) result.unconfirmed.push(`the temporary directory could not be removed: ${left}`);
  return result;
}

module.exports = { run };
