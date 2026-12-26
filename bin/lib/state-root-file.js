"use strict";
// One JSON file directly under the first state root (listStateRoots()[0]), read and written whole.
//   stateRootFile(name) -> absolute path; readJsonFile(p) -> the parsed value, or null when absent or unparsable;
//   writeJsonAtomic(p, value) -> writes a temp sibling, then renames it over p (a reader never sees a partial file).
// A record meant to last keeps a dot out of its name: zombie-cleanup reaps a dotted .json by its 30-day mtime.

const fs = require("fs");
const path = require("path");
const { listStateRoots } = require("../../hooks/workflow-state/state-io/state-root");
const { renameWithRetry } = require("../../hooks/workflow-state/state-io/rename-retry");

const stateRootFile = (name) => path.join(listStateRoots()[0], name);

function readJsonFile(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value));
    renameWithRetry(tmp, p);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the temp file may not exist */ }
    throw e;
  }
}

module.exports = { stateRootFile, readJsonFile, writeJsonAtomic };
