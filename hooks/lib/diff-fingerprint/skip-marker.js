"use strict";
// #3170 S1-3 — a plan step the session skipped keys its absent artifact by a fixed value, so a skip
// is not read as a missing input (#3074, #2859). An unreadable or unresolvable state is never a skip.

function isPlanStepSkipped(sessionId, name) {
  try {
    const { PLAN_STEP_TABLE } = require("../../workflow-state/plan-step-table");
    const step = Object.keys(PLAN_STEP_TABLE).find((s) => PLAN_STEP_TABLE[s].suffix === name);
    if (!step) return false;
    const state = require("../../workflow-state/state-io").readState(sessionId);
    const entry = state && state.steps && state.steps[step];
    return Boolean(entry) && entry.status === "skipped";
  } catch (_) {
    return false;
  }
}

const skipValue = (name) => `skipped:${name}`;

module.exports = { isPlanStepSkipped, skipValue };
