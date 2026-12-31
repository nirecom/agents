#!/usr/bin/env node
// PreToolUse hook (matcher Skill, #3056): deny the model a state-changing PM skill (names.js PM_STATE_SKILLS).
// Those commands change who supervises what, so the model never starts one; their SKILL.md carries
// disable-model-invocation too, and this guard holds if Claude Code ignores that key. A plugin-prefixed name
// is matched on its part after the last ':'. The deny text lets the model follow SKILL.md only after the
// writer has recorded the user's command. Fail-closed: input that cannot be read as a Skill call is denied.
// USER_ONLY_SPAWN_SKILLS (#3380) are denied the same way: only the user starts a PM session.
// WORKFLOW_OFF is no bypass (marker-bypass-contract.md).
"use strict";

const { readHookInput } = require("./lib/read-stdin");
const { deny } = require("./lib/permission-decision-output");
const { PM_STATE_SKILLS, USER_ONLY_SPAWN_SKILLS, skillMdPath } = require("./pm-session/names");

const HOOK = "deny-llm-pm-command.js";

function denyText(name) {
  const op = name.replace(/^pm-/, "");
  return `/${name} changes the PM assignment or level, so the model never runs it. Only when this prompt has a \`[pm-session] op=${op}\` context, Read ${skillMdPath(name)} and follow its procedure; without that context do nothing, and when the user wants it, ask the user to type /${name} (with its arguments) in the PM session. (Hook: ${HOOK})`;
}

function spawnDenyText(name) {
  return `/${name} starts a session only the user may start, so the model never runs it, by this skill or by its command. When a session is wanted, ask the user to type /${name} with its arguments. (Hook: ${HOOK})`;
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
  const name = skill.trim().replace(/^\//, "").toLowerCase().split(":").pop().trim();
  if (USER_ONLY_SPAWN_SKILLS.includes(name)) return deny(spawnDenyText(name));
  return PM_STATE_SKILLS.includes(name) ? deny(denyText(name)) : null;
}

if (require.main === module) {
  let out;
  try { out = decide(readHookInput()); } catch (_) { out = deny(`the Skill call could not be read, so it is denied. (Hook: ${HOOK})`); }
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

module.exports = { decide };
