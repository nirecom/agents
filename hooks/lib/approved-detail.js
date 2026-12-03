"use strict";
// #1993 S1 — the approved detail plan of a session: listed only once its detail step is complete.
// Shared by the review-tests manifest (hash), bin/approved-plan-paths and the review-loop builder.

// { status: "none" | "present" | "unreadable", path }. An invalid sid or a complete step without
// its plan file is "unreadable" so callers fail closed.
function approvedDetailPath(sessionId) {
  const { SESSION_ID_VALID_RE, readState } = require("../workflow-state/state-io/core");
  if (typeof sessionId !== "string" || !SESSION_ID_VALID_RE.test(sessionId)) return { status: "unreadable", path: null };
  const state = readState(sessionId);
  const step = state && state.steps && state.steps.detail;
  if (!step || step.status !== "complete") return { status: "none", path: null };
  const { ownedArtifactPath, artifactPresence } = require("./diff-fingerprint");
  const { getWorkflowPlansDir } = require("./workflow-plans-dir");
  const { toWindowsPath } = require("./branch-diff");
  try {
    const abs = ownedArtifactPath(toWindowsPath(getWorkflowPlansDir()), sessionId, "detail");
    if (!abs || artifactPresence(abs) !== "present") return { status: "unreadable", path: abs || null };
    return { status: "present", path: abs };
  } catch {
    return { status: "unreadable", path: null };
  }
}

module.exports = { approvedDetailPath };
