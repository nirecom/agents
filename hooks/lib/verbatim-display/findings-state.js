"use strict";
// hooks/lib/verbatim-display/findings-state.js — does the session still owe the user its supervisor findings (#3382)?

const fs = require("fs");
const { findingSegments } = require("../supervisor-findings-render");

// readSupervisor(sid) -> the supervisor state, {} when there is none, null when it cannot be read. The writer's
// readState answers null for both.
function readSupervisor(sid) {
  try {
    const file = require("../../workflow-state/state-io/control-dir").controlPath(sid, "supervisor-state.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    return state && typeof state === "object" ? state : null;
  } catch (e) {
    return e && e.code === "ENOENT" ? {} : null;
  }
}

// findingsState(sid) -> "none" (nothing to show) | "owed" | "surfaced" | "unreadable".
function findingsState(sid) {
  const state = readSupervisor(sid);
  if (state === null) return "unreadable";
  const alert = state.alert || {};
  if (alert.findings_surfaced_at) return "surfaced";
  return findingSegments(alert.findings) === null ? "none" : "owed";
}

module.exports = { findingsState, readSupervisor };
