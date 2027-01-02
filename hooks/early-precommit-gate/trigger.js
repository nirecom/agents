"use strict";
// Which tool call stands at a boundary of the early pre-commit check (#3085).
// Runs before every command and Skill, so the heavier parsers load only for a likely match.

const { isCommandTool, commandListOf } = require("../lib/tool-command-text");
const { skillNameOf } = require("../lib/step-in-flight-policy");

const COMMAND_STEPS = ["write_tests", "write_code"];
const SKILL_STEPS = Object.freeze({ "review-tests": "write_tests", "review-docs": "docs" });
const LIKELY_RE = /next-step|WORKFLOW_MARK_STEP_/;
const MARK_COMPLETE_RE = /WORKFLOW_MARK_STEP_([a-z_]+)_complete>>/;

const hasPair = (tokens, flag, value) => tokens.some((t, i) => t === flag && tokens[i + 1] === value);

function completesByNextStep(command, step) {
  const { runsCli, tokenizeSegments } = require("../lib/workflow-driver-commands");
  return runsCli(command, "next-step", { option: ["--step", step] }) && tokenizeSegments(command).some((tokens) =>
    tokens.includes("--advance") && hasPair(tokens, "--step", step)
    && (tokens.includes("--complete") || hasPair(tokens, "--status", "complete")));
}

function commandStep(input) {
  const commands = commandListOf(input.tool_name, input.tool_input);
  if (!commands.some((c) => LIKELY_RE.test(c))) return null;
  const byCli = COMMAND_STEPS.find((step) => commands.some((c) => completesByNextStep(c, step)));
  if (byCli) return byCli;
  // A subagent's sentinel completes nothing.
  if (require("../lib/subagent-detect").isSubagentCall(input)) return null;
  const { clean, sentinelParts } = require("../lib/sentinel-command").analyzeSentinelCommand(input.tool_name, input.tool_input);
  if (!clean) return null;
  const marked = sentinelParts.map((part) => (MARK_COMPLETE_RE.exec(part) || [])[1]);
  return COMMAND_STEPS.find((step) => marked.includes(step)) || null;
}

// triggerOf(input) -> { step, trigger: "command" | "skill" } or null.
function triggerOf(input) {
  if (input.tool_name === "Skill") {
    const name = skillNameOf(input.tool_input);
    return name && Object.hasOwn(SKILL_STEPS, name) ? { step: SKILL_STEPS[name], trigger: "skill" } : null;
  }
  const step = isCommandTool(input.tool_name) ? commandStep(input) : null;
  return step ? { step, trigger: "command" } : null;
}

module.exports = { triggerOf };
