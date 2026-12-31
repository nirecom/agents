"use strict";
// bin/worker-dispatch/control-file.js — the `derived-control-file` capability type.
// The value is DERIVED from the validated session id as <workflowDir>/<sid>.control/<name>
// (docs/architecture/claude-code/state-dirs.md); a caller never chooses it.

const { realAbs, samePath } = require("./anchor");
const controlDir = require("../../hooks/workflow-state/state-io/control-dir");

const RE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

function isSid(v) {
  return typeof v === "string" && RE_SESSION_ID.test(v);
}

// `field.control` is the file name; `{root}` is the payload's root_issue_number.
function controlNameFor(field, payload) {
  const tpl = field && typeof field.control === "string" ? field.control : null;
  if (tpl === null) return { error: "declares no control file name" };
  if (!tpl.includes("{root}")) return { name: tpl };
  const root = payload ? payload.root_issue_number : null;
  if (typeof root !== "number" || !Number.isInteger(root) || root < 1) {
    return { error: "cannot be derived without an integer 'root_issue_number'" };
  }
  return { name: tpl.replace("{root}", String(root)) };
}

// The payload's own session_id, else the sid carried by a control-dir payload path.
function controlSidFor(anchors, payload) {
  const own = payload ? payload.session_id : undefined;
  if (own !== undefined && own !== null) return isSid(own) ? own : null;
  const fromPath = anchors ? anchors.payloadSid : null;
  return isSid(fromPath) ? fromPath : null;
}

function checkDerivedControlFile(value, field, anchors, payload) {
  const sid = controlSidFor(anchors, payload);
  const named = controlNameFor(field, payload);
  const absent = value === undefined || value === null;
  if (sid === null || named.error) {
    if (absent) return { value: undefined };
    return { error: sid === null ? "cannot be derived without a well-formed session id" : named.error };
  }
  let derived = null;
  try {
    derived = realAbs(controlDir.controlPath(sid, named.name, { forWrite: true }));
  } catch (e) {
    return { error: `cannot be derived: ${e && e.message ? e.message : "control dir unusable"}` };
  }
  if (absent) return { value: derived };
  if (typeof value !== "string" || !samePath(value, derived)) {
    return { error: `must be omitted (derived as <session control dir>/${named.name})` };
  }
  return { value: derived };
}

module.exports = { checkDerivedControlFile, controlSidFor };
