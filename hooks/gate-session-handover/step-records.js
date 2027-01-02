"use strict";
// hooks/gate-session-handover/step-records.js — which workflow step a tool call starts or records (#3334).

const { isCommandTool, commandListOf } = require("../lib/tool-command-text");
const { isWorkflowStateDriverCommand, runsCli } = require("../lib/workflow-driver-commands");

const ADVANCE_CLIS = ["next-step", "record-skip-judgment", "set-deliverable-type", "set-workflow-type"];
const MARK_RE = /^MARK_STEP_([a-z_]+)_(?:complete|skipped|pending|in_progress)$/;
const NOT_NEEDED_RE = /^([A-Z_]+)_NOT_NEEDED$/;
const OWN_SENTINELS = Object.freeze({
  CLARIFY_INTENT_COMPLETE: "clarify_intent",
  CONFIRM_INTENT: "clarify_intent",
  CONFIRM_OUTLINE: "outline",
  CONFIRM_DETAIL: "detail",
  BRANCHING_COMPLETE: "branching_complete",
  BRANCHING_DECIDED: "branching_complete",
  REVIEW_TESTS_COMPLETE: "review_tests",
  REVIEW_TESTS_WARNINGS: "review_tests",
  REVIEW_TESTS_WARNINGS_ACCEPTED: "review_tests",
  RUN_TESTS_UNRUNNABLE_ACCEPTED: "run_tests",
  USER_VERIFIED: "user_verification",
});

// skillOf(input) -> the name of the skill a Skill call starts, else null.
function skillOf(input) {
  const name = input.tool_name === "Skill" && input.tool_input && input.tool_input.skill;
  return typeof name === "string" && name ? name.trim().replace(/^\//, "") : null;
}

const commandsOf = (input) => (isCommandTool(input.tool_name) ? commandListOf(input.tool_name, input.tool_input) : []);

// sentinelNames(input) -> the names after `WORKFLOW_` of the sentinels the call emits.
function sentinelNames(input) {
  if (!isCommandTool(input.tool_name)) return [];
  const { sentinelParts } = require("../lib/sentinel-command").analyzeSentinelCommand(input.tool_name, input.tool_input);
  return sentinelParts.map((part) => (/<<WORKFLOW_([A-Za-z_]+)/.exec(part) || [])[1]).filter(Boolean);
}

function stepOfSentinel(name) {
  const named = MARK_RE.exec(name);
  if (named) return named[1];
  const skipped = NOT_NEEDED_RE.exec(name);
  return skipped ? skipped[1].toLowerCase() : OWN_SENTINELS[name] || null;
}

// recordsStep(input, step) -> whether the call records that step, by a sentinel or by an advance-class command.
function recordsStep(input, step) {
  if (sentinelNames(input).some((name) => stepOfSentinel(name) === step)) return true;
  return commandsOf(input).some((command) => isWorkflowStateDriverCommand(command)
    && (runsCli(command, "next-step", { option: ["--mark", step] }) || ADVANCE_CLIS.some((cli) => runsCli(command, cli, { option: ["--step", step] }))));
}

// recordsAnyStep(input) -> the same for whatever step; going back with RESET_FROM counts too.
function recordsAnyStep(input) {
  if (sentinelNames(input).some((name) => stepOfSentinel(name) !== null || name.startsWith("RESET_FROM_"))) return true;
  return commandsOf(input).some(isWorkflowStateDriverCommand);
}

module.exports = { skillOf, recordsStep, recordsAnyStep };
