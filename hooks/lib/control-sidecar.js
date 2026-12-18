"use strict";
// Small JSON sidecars in the session's control dir (#2430): the progress pressure
// baseline, the risk stamp and the directive delivery ledger. A file with several writers goes through
// updateSidecar (one lock per file); this module only owns the path rule, the tmp + rename write and that
// lock, never the contents. They are control files: <WORKFLOW_STATE_DIR>/<sid>.control/<suffix>.

const fs = require("fs");
const { controlPath, diagnoseControlMigration } = require("../workflow-state/state-io/control-dir");
const { SESSION_ID_VALID_RE } = require("../workflow-state/state-io/core");
const { withLock } = require("./jsonl-rotating-log");

// <WORKFLOW_STATE_DIR>/<sid>.control/<suffix>, or null for an invalid sid (path-traversal guard).
// Throws only what controlPath throws (refused control dir, migration conflict).
function sidecarPath(sid, suffix, opts) {
  if (typeof sid !== "string" || !SESSION_ID_VALID_RE.test(sid)) return null;
  return controlPath(sid, suffix, opts);
}

// Parsed object, or null when absent / unreadable / not an object. Never throws.
function readSidecar(sid, suffix) {
  try {
    const p = sidecarPath(sid, suffix);
    if (p === null) return null;
    const v = JSON.parse(fs.readFileSync(p, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch (e) {
    diagnoseControlMigration(e, "control-sidecar");
    return null;
  }
}

// true on success. Never throws; a failed write leaves no tmp file behind.
function writeSidecar(sid, suffix, obj) {
  let p;
  try {
    p = sidecarPath(sid, suffix, { forWrite: true });
    if (p === null) return false;
  } catch (e) {
    diagnoseControlMigration(e, "control-sidecar");
    return false;
  }
  const tmpPath = `${p}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(obj), "utf8");
    fs.renameSync(tmpPath, p);
    return true;
  } catch (_e) {
    try {
      fs.unlinkSync(tmpPath);
    } catch (_e2) {
      /* nothing to clean up */
    }
    return false;
  }
}

// updateSidecar(sid, suffix, fn, opts) -> result | null. fn(cur) -> {patch, result} | null runs under
// <file>.lock (not reentrant); cur is {} when absent or corrupt. A patch equal to cur skips the write.
// opts.lockWaitMs bounds the wait. Null on an invalid sid, lock timeout, throw or write failure.
function updateSidecar(sid, suffix, fn, opts) {
  try {
    const file = sidecarPath(sid, suffix, { forWrite: true });
    if (file === null) return null;
    const lockOpts = opts && typeof opts.lockWaitMs === "number" ? { maxWaitMs: opts.lockWaitMs } : null;
    return withLock(`${file}.lock`, lockOpts, () => {
      const cur = readSidecar(sid, suffix) || {};
      const out = fn(cur);
      if (!out) return null;
      const patch = out.patch || {};
      const changed = Object.keys(patch).some((k) => JSON.stringify(patch[k]) !== JSON.stringify(cur[k]));
      if (changed && !writeSidecar(sid, suffix, Object.assign({}, cur, patch))) return null;
      return out.result === undefined ? null : out.result;
    });
  } catch (e) {
    diagnoseControlMigration(e, "control-sidecar");
    return null;
  }
}

// Epoch ms from a number, a Date or an ISO string; null when unparseable.
function toMillis(value) {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

module.exports = { sidecarPath, readSidecar, writeSidecar, updateSidecar, toMillis };
