"use strict";
// hooks/gate-session-handover/upstream.js — from the handover signal to its settlement a workflow session may finish the
// step it is in, but may not begin the next one (#3334).

const { isCommandTool } = require("../lib/tool-command-text");
const { skillOf, recordsStep } = require("./step-records");

const command = (verb, sid) => `node "$AGENTS_MAIN_ROOT/bin/session-handover" ${verb} --session ${sid}`;

// upstream(input, {nowMs}) -> the refusal text, or null.
function upstream(input, { nowMs }) {
  const skill = skillOf(input);
  if (!skill && !isCommandTool(input.tool_name)) return null;
  const sid = input.session_id;
  const { NONE_LEFT, signalOf } = require("../lib/session-handover/signal");
  const { signal, nextStep, sessionType } = signalOf(sid, { nowMs });
  if (!signal || sessionType !== "workflow" || !nextStep || nextStep === NONE_LEFT) return null;
  const begins = skill
    ? require("../../bin/workflow/lib/next-step/steps").STEP_TO_SKILL[nextStep] === skill
    : recordsStep(input, nextStep);
  if (!begins) return null;
  return `[session-handover] The step ${nextStep} belongs to a new session: this one is being handed over. Bring session-progress.md up to date, run \`${command("ready", sid)}\`, and end the turn. ` +
    "To keep working here instead, the user approves `echo \"<<WORKFLOW_SESSION_HANDOVER_SKIPPED: {reason}>>\"`.";
}

module.exports = { upstream };
