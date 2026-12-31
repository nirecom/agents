"use strict";
// bin/worker-dispatch/payload.js — payload file location, loading and structural validation.
// The payload is a JSON *file* published by bin/worker-dispatch-payload into
// <workflowDir>/<sid>.control/worker-<w>[-<seq>].json, never inline argv: free text would
// otherwise have to survive the main-worktree guard's UNSAFE_ARG_VALUE_RE reject set.
// Loading is byte-preserving; capability.js owns typing and containment.

const fs = require("fs");
const path = require("path");

const { absPath, samePath } = require("./anchor");

const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const RE_SESSION_ID = /^[A-Za-z0-9_-]+$/;
const RE_CONTROL_PAYLOAD = /^worker-[a-z0-9]+(?:-[a-z0-9]+)*\.json$/;

// A session's control dir may sit under any state root (#2511), so every root is accepted.
function controlForm(abs, stateRoots) {
  if (!Array.isArray(stateRoots) || stateRoots.length === 0) return null;
  const parent = path.dirname(abs);
  const base = path.basename(abs);
  const m = /^(.+)\.control$/.exec(path.basename(parent));
  if (m === null || !stateRoots.some((r) => samePath(path.dirname(parent), r))) return null;
  const sid = m[1];
  if (!RE_SESSION_ID.test(sid)) throw new Error("payload control directory names a malformed session id");
  if (base.endsWith(".draft.json") || !RE_CONTROL_PAYLOAD.test(base)) {
    throw new Error("payload file name must be worker-<name>[-<seq>].json");
  }
  let st = null;
  try {
    st = fs.lstatSync(parent);
  } catch (e) {
    throw new Error("payload control directory does not exist", { cause: e });
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error("payload control directory must be a real directory");
  }
  const stem = base.slice(0, -".json".length);
  return { sid, name: base, stem };
}

// Returns { abs, sid, name, stem }; throws when the path is not a publishable payload.
function locatePayload(file, opts) {
  const abs = absPath(file);
  if (abs === null) throw new Error("payload path must be an absolute path");
  const found = controlForm(abs, (opts || {}).stateRoots);
  if (found === null) throw new Error("payload file must live in the session control directory");
  return Object.assign({ abs }, found);
}

function loadPayload(file) {
  const abs = absPath(file);
  if (abs === null) throw new Error("payload path must be an absolute path");
  let stat = null;
  try {
    stat = fs.lstatSync(abs);
  } catch (e) {
    throw new Error("payload file does not exist", { cause: e });
  }
  if (!stat.isFile()) throw new Error("payload path is not a regular file");
  if (stat.size > MAX_PAYLOAD_BYTES) throw new Error("payload file is too large");

  const raw = fs.readFileSync(abs, "utf8");
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error("payload file is not valid JSON", { cause: e });
  }
}

// Structural gate only: shape of the document and the key set. Value typing is
// capability.js — a key that merely exists has proven nothing about what it may cause.
function validateStructure(payload, entry) {
  const errors = [];
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, errors: ["payload must be a JSON object"] };
  }
  const spec = entry && entry.payloadSpec ? entry.payloadSpec : {};
  for (const key of Object.keys(payload)) {
    if (!Object.prototype.hasOwnProperty.call(spec, key)) {
      errors.push(`unknown field '${key}'`);
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = { locatePayload, loadPayload, validateStructure, MAX_PAYLOAD_BYTES };
