"use strict";
// The global ignore layer (#3166): the managed block goes into the default file, then into the
// recorded core.excludesFile target, and only then is git asked for the current target. All file
// work is done before the git spawns, so a zero git slice still leaves both files current. Last, a
// written file inside a repo work tree gets its tracked state (tracked-target.js).

const fs = require("fs");
const path = require("path");

const { applyManagedBlock } = require("./managed-block");
const { defaultGlobalIgnorePath, readRecord, writeRecord, resolveExcludesTarget } = require("./excludes-target");
const { locateRepoFiles, inspectRepoFiles } = require("./tracked-target");

function key(p) {
  let v = path.resolve(p);
  try {
    v = fs.realpathSync(v);
  } catch (_e) { /* missing: compare the lexical form */ }
  return process.platform === "win32" ? v.toLowerCase() : v;
}

// -> { files: [{ role, path, status, detail, repo?, tracked?, trackedDetail? }], resolve }
function applyGlobalLayer({ deadline, gitSliceMs, trackedCapMs = 10000, reserveMs = 0 } = {}) {
  const files = [];
  const applyTo = (role, file) => files.push(Object.assign({ role, path: file }, applyManagedBlock(file)));
  const def = defaultGlobalIgnorePath();
  try {
    fs.mkdirSync(path.dirname(def), { recursive: true });
  } catch (_e) { /* applyManagedBlock reports the missing parent as error */ }
  applyTo("default", def);
  const done = new Set([key(def)]);
  const rec = readRecord();
  if (rec !== null && !done.has(key(rec)) && fs.existsSync(rec)) {
    applyTo("recorded", rec);
    done.add(key(rec));
  }
  const slice = gitSliceMs !== undefined ? gitSliceMs : (deadline ? deadline.sliceMs(10000) : 10000);
  const resolve = resolveExcludesTarget({ timeoutMs: slice });
  if (resolve.status === "resolved") {
    // A current target deleted since the last run is recreated here (step 2 never recreates it).
    if (!done.has(key(resolve.path))) applyTo("excludesFile", resolve.path);
    if (rec === null || key(rec) !== key(resolve.path)) resolve.recorded = writeRecord(resolve.path);
  } else if ((resolve.status === "none" || resolve.status === "relative") && rec !== null) {
    // failed / skipped keep the record: the next run still applies the last known target.
    resolve.recorded = writeRecord(null);
  }
  locateRepoFiles(files);
  if (files.some((f) => f.repo)) inspectRepoFiles(files, deadline ? deadline.sliceMs(trackedCapMs, reserveMs) : trackedCapMs);
  return { files, resolve };
}

module.exports = { applyGlobalLayer };
