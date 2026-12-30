"use strict";
// hooks/workflow-state/plan-impact/snapshot-store.js — the text of each confirmed plan version
// (#2929): <first_session_id>.control/plan-confirmed-<step>-<sha256>.md.

const fs = require("fs");
const crypto = require("crypto");
const { controlPath } = require("../state-io/control-dir");

const nameOf = (step, sha) => `plan-confirmed-${step}-${sha}.md`;
const shaOf = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// writeControlFile(sid, name, data) -> its path. Temp file then rename, so a reader never sees half a file.
function writeControlFile(sid, name, data) {
  const dst = controlPath(sid, name, { forWrite: true });
  const tmp = `${dst}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, dst);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return dst;
}

// verifiedSnapshotPath(ownerSid, step, sha) -> its path. Throws when the file is missing or altered.
function verifiedSnapshotPath(ownerSid, step, sha) {
  const file = controlPath(ownerSid, nameOf(step, sha));
  if (shaOf(fs.readFileSync(file)) !== sha) throw new Error(`the saved ${step} version does not match its hash`);
  return file;
}

function saveSnapshot(ownerSid, step, sha, text) {
  try {
    verifiedSnapshotPath(ownerSid, step, sha);
  } catch (_) {
    writeControlFile(ownerSid, nameOf(step, sha), text);
  }
}

module.exports = { writeControlFile, verifiedSnapshotPath, saveSnapshot };
