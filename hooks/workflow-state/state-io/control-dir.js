"use strict";
// hooks/workflow-state/state-io/control-dir.js
// The one resolver for per-session control files: <WORKFLOW_STATE_DIR>/<sid>.control/<name>.
// Policy and inventory: docs/architecture/claude-code/state-dirs.md.
const fs = require("fs");
const path = require("path");
const {
  STATE_SID_RE: CONTROL_SID_RE,
  assertValidStateSid: assertValidControlSid,
  getStateRoot,
  getSessionStateDir,
} = require("./state-root");

const CONTROL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function getSessionControlDir(sid) {
  assertValidControlSid(sid);
  return path.join(getSessionStateDir(sid), `${sid}.control`);
}

const WORKER_LOGS_DIRNAME = "worker-logs";

function getWorkerLogsDir() {
  return path.join(getStateRoot(), WORKER_LOGS_DIRNAME);
}

function assertControlName(name) {
  if (typeof name !== "string" || !CONTROL_NAME_RE.test(name) || name.includes("..")) {
    throw new Error(`control-dir: invalid control file name: ${JSON.stringify(name)}`);
  }
}

// A <sid>.control that is a symlink or a non-directory is refused for reads and writes alike.
function assertRealControlDir(dir) {
  let st;
  try { st = fs.lstatSync(dir); } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`control-dir: ${dir} is not a real directory (symlink or file refused)`);
  }
  return true;
}

function ensureControlDir(dir) {
  if (assertRealControlDir(dir)) return;
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try { fs.mkdirSync(dir); } catch (e) { if (e.code !== "EEXIST") throw e; }
  assertRealControlDir(dir);
}

function controlPath(sid, name, opts) {
  const dir = getSessionControlDir(sid);
  assertControlName(name);
  if (opts && opts.forWrite) ensureControlDir(dir);
  else assertRealControlDir(dir);
  return path.join(dir, name);
}

// The directory itself, refused when it is a symlink; created only for writers.
function sessionControlDir(sid, opts) {
  const dir = getSessionControlDir(sid);
  if (opts && opts.forWrite) ensureControlDir(dir);
  else assertRealControlDir(dir);
  return dir;
}

module.exports = {
  CONTROL_NAME_RE,
  CONTROL_SID_RE,
  assertValidControlSid,
  getSessionControlDir,
  WORKER_LOGS_DIRNAME,
  getWorkerLogsDir,
  assertRealControlDir,
  sessionControlDir,
  controlPath,
  assertControlName,
};
