#!/usr/bin/env node
// PreToolUse hook (matcher Skill, #3056): deny the model a state-changing PM skill (names.js PM_STATE_SKILLS).
// Those commands change who supervises what, so only a line the user types runs them; their SKILL.md carries
// disable-model-invocation too, and this guard holds if Claude Code ignores that key. Fail-closed: input that
// cannot be read as a Skill call is denied. WORKFLOW_OFF is no bypass (marker-bypass-contract.md).
"use strict";

const { readHookInput } = require("./lib/read-stdin");
const { deny } = require("./lib/permission-decision-output");
const { PM_STATE_SKILLS } = require("./pm-session/names");

const HOOK = "deny-llm-pm-command.js";

function denyText(name) {
  return `/${name} changes the PM assignment or level, so only the user runs it: ask the user to type /${name} (with its arguments) in the PM session. (Hook: ${HOOK})`;
}

// decide(r) -> the deny output, or null to let the call through.
function decide(r) {
  if (!r || r.kind !== "ok" || !r.input || typeof r.input !== "object" || Array.isArray(r.input)) {
    return deny(`the Skill call could not be read, so it is denied. (Hook: ${HOOK})`);
  }
  const input = r.input;
  if (typeof input.tool_name === "string" && input.tool_name !== "Skill") return null;
  const skill = input.tool_input && typeof input.tool_input === "object" ? input.tool_input.skill : undefined;
  if (typeof skill !== "string") return deny(`the Skill call names no skill, so it is denied. (Hook: ${HOOK})`);
  const name = skill.trim().replace(/^\//, "").toLowerCase();
  return PM_STATE_SKILLS.includes(name) ? deny(denyText(name)) : null;
}

if (require.main === module) {
  let out;
  try { out = decide(readHookInput()); } catch (_) { out = deny(`the Skill call could not be read, so it is denied. (Hook: ${HOOK})`); }
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

module.exports = { decide };
