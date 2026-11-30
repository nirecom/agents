"use strict";
// #2256 / #3170 S1 — the plan side of the input key: each named artifact is digested over its
// normalized text (./normalize-plan), a skipped plan step over its fixed value (./skip-marker).

const fs = require("fs");
const crypto = require("crypto");
const { toWindowsPath } = require("../branch-diff");
const { getWorkflowPlansDir } = require("../workflow-plans-dir");
const { normalizePlanBytes } = require("./normalize-plan");
const { isPlanStepSkipped, skipValue } = require("./skip-marker");

const KEY_VERSION_PREFIX = "n1:";
const CHUNK_BYTES = 64 * 1024;

function readAll(absPath) {
  const fd = fs.openSync(absPath, "r");
  try {
    const chunks = [];
    for (;;) {
      const buf = Buffer.allocUnsafe(CHUNK_BYTES);
      const read = fs.readSync(fd, buf, 0, CHUNK_BYTES, null);
      if (read <= 0) break;
      chunks.push(buf.subarray(0, read));
    }
    return Buffer.concat(chunks);
  } finally {
    fs.closeSync(fd);
  }
}

// statSync, not existsSync: existsSync folds EACCES and friends into "absent".
function artifactPresence(abs) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch (err) {
    const code = err && err.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") return "unreadable";
    // A stat ENOENT with something still at the path (a dangling symlink) is unreadable, not absent.
    try {
      fs.lstatSync(abs);
    } catch (lerr) {
      const lcode = lerr && lerr.code;
      return lcode === "ENOENT" || lcode === "ENOTDIR" ? "absent" : "unreadable";
    }
    return "unreadable";
  }
  return st.isFile() ? "present" : "unreadable";
}

// Every generation of a session chain reads <first_session_id>-<name>.md (#2633, #2748); null when
// the resolver rejects the name, which the caller treats as absent.
function ownedArtifactPath(dir, sessionId, name) {
  try {
    const { resolvePlanArtifactOwner } = require("../../workflow-state/plan-artifact-owner");
    return resolvePlanArtifactOwner(sessionId, name, undefined, { plansDir: dir }).path;
  } catch (_) {
    return null;
  }
}

function digestArtifacts(plansDir, sessionId, artifactNames) {
  const { SESSION_ID_VALID_RE } = require("../../workflow-state/state-io/core");
  if (typeof sessionId !== "string" || !SESSION_ID_VALID_RE.test(sessionId) || !Array.isArray(artifactNames) || artifactNames.length === 0) {
    return { key: null, unreadable: [] };
  }
  const unreadable = [];
  try {
    const dir = toWindowsPath(plansDir || getWorkflowPlansDir());
    const hash = crypto.createHash("sha256");
    for (const name of artifactNames) {
      const abs = ownedArtifactPath(dir, sessionId, name);
      const presence = abs === null ? "absent" : artifactPresence(abs);
      if (presence === "absent") {
        if (!isPlanStepSkipped(sessionId, name)) return { key: null, unreadable };
        hash.update(name);
        hash.update("\0");
        hash.update(skipValue(name));
        hash.update("\0");
        continue;
      }
      if (presence === "unreadable") {
        unreadable.push(name);
        continue;
      }
      let body;
      try {
        body = readAll(abs);
      } catch (_) {
        unreadable.push(name);
        continue;
      }
      hash.update(name);
      hash.update("\0");
      hash.update(normalizePlanBytes(body));
      hash.update("\0");
    }
    return { key: unreadable.length > 0 ? null : KEY_VERSION_PREFIX + hash.digest("hex"), unreadable };
  } catch (_) {
    return { key: null, unreadable: artifactNames.slice() };
  }
}

module.exports = { KEY_VERSION_PREFIX, artifactPresence, ownedArtifactPath, digestArtifacts };
