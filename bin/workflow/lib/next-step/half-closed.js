"use strict";
// half-closed.js — a state whose pre_final_report_gate alone was completed before #3382 made the two marks one write.
// deletion-condition: no workflow state holds pre_final_report_gate complete with final_report open that was written before the #3382 merge

const { isSettledStatus } = require("../../../../hooks/workflow-state/state-io");
const { isStepRequired } = require("../../../../hooks/workflow-state/step-table");
const { resolveSessionProfile } = require("../../../../hooks/workflow-state/session-profile");
const { isWorkflowEnded } = require("../../../../hooks/lib/workflow-exits");

// halfClosedAnswer(sid, state) -> the emit() arguments that send the session back to the close, or null.
function halfClosedAnswer(sid, state) {
  const statusOf = (step) => ((state.steps || {})[step] || {}).status;
  if (statusOf("pre_final_report_gate") !== "complete" || isSettledStatus(statusOf("final_report"))) return null;
  if (isWorkflowEnded(sid)) return null;
  if (!isStepRequired(resolveSessionProfile(state, sid, { repoDir: null }), "final_report")) return null;
  return ["invoke", "session-close", "Run /session-close via the Skill tool.", "pre_final_report_gate"];
}

module.exports = { halfClosedAnswer };
