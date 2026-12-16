"use strict";
// Predicate: is this PreToolUse/PostToolUse call from a subagent?
//
// Empirically confirmed: agent_id is populated in subagent PreToolUse payloads
// and absent in main conversation (docs/hook-block-tests-direct.md:72-77).
// Fail-safe: returns false when agent_id is absent (treats as main conversation)
// so PostToolUse backstop in workflow-mark.js falls back to normal processing
// when the data gap applies.
// isMainToolCall: a main-session PostToolUse with a tool_use_id; session_id is not looked at.

function isSubagentCall(input) {
  return !!(input && typeof input.agent_id === "string" && input.agent_id.length > 0);
}

function isMainToolCall(input) {
  if (!input || typeof input !== "object") return false;
  if (input.hook_event_name !== "PostToolUse") return false;
  if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return false;
  return !isSubagentCall(input);
}

module.exports = { isSubagentCall, isMainToolCall };
