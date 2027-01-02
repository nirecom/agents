"use strict";
// The workflow status block of SessionStart, in two halves (#3380): session-start.js prints the recorded status of
// every step without a child process, and session-start-followup.js adds the steps whose derived status differs.

const { readState, reconcileEffectiveState, VALID_STEPS } = require("../workflow-state");

const recordedOf = (state, step) => ((state && state.steps && state.steps[step]) || {}).status || "pending";

function readStateOrNull(sessionId) {
  try {
    return sessionId ? readState(sessionId) : null;
  } catch (_) {
    return null;
  }
}

function recordedStatusLines(sessionId) {
  const state = readStateOrNull(sessionId);
  return [
    "# Workflow status (this session)",
    "These are the recorded statuses; a step whose derived status differs is listed separately.",
    ...VALID_STEPS.map((step) => `- ${step}: ${recordedOf(state, step)}`),
  ];
}

// derivedStatusLines(state, sessionId, worktree) -> one line per step the gates see differently from the record (#1681).
// worktree: the checkout of the session, or null for CLAUDE_PROJECT_DIR.
function derivedStatusLines(state, sessionId, worktree) {
  if (!state || !state.steps) return [];
  let snapshot;
  try {
    const repoDir = worktree || process.env.CLAUDE_PROJECT_DIR;
    const { resolveSessionProfile } = require("../workflow-state/session-profile");
    snapshot = reconcileEffectiveState(state, sessionId, {
      resolveAll: true, repoDir, profile: resolveSessionProfile(state, sessionId, { repoDir }),
    });
  } catch (_) {
    return [];
  }
  const lines = [];
  for (const step of VALID_STEPS) {
    const recorded = recordedOf(state, step);
    const derived = snapshot && snapshot.steps && snapshot.steps[step] ? snapshot.steps[step].status : recorded;
    if (derived !== recorded) lines.push(`- ${step}: ${derived} (recorded: ${recorded})`);
  }
  return lines;
}

module.exports = { recordedStatusLines, derivedStatusLines, readStateOrNull, recordedOf };
