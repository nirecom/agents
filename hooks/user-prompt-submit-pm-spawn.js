#!/usr/bin/env node
// UserPromptSubmit hook (#3380): start a PM session when the user typed `/pm-spawn`, and hand the result to the model
// as `[pm-spawn]` context. The prompt itself proves the user asked, which a command run by the model cannot.
// Always exit 0: a prompt is never blocked, and any other prompt gets no output.
"use strict";

const { readHookInput } = require("./lib/read-stdin");
const { classifyTypedSlashCommand, hasLaterLineText } = require("./lib/typed-slash-command");
const { USER_ONLY_SPAWN_SKILLS } = require("./pm-session/names");

// Equal to the timeout of this hook in settings.json.
const HOOK_TIMEOUT_MS = 10000;

const notStarted = (why) => `[pm-spawn] not started: ${why}`;

// contextFor(input) -> the text to add, or null when the prompt is not this hook's.
async function contextFor(input) {
  const c = classifyTypedSlashCommand(input.prompt, USER_ONLY_SPAWN_SKILLS);
  if (c.status === "undecidable" && /\/pm-spawn/i.test(input.prompt)) {
    return notStarted("the head of the prompt could not be read. Ask the user to type /pm-spawn again as a prompt of its own.");
  }
  if (c.status !== "hit") return null;
  if (hasLaterLineText(input.prompt)) return notStarted("/pm-spawn takes one line. Ask the user to put the whole theme on the line of the command.");
  const { spawnSession, reportOf } = require("../bin/lib/session-spawn");
  const result = await spawnSession({ kind: "pm", origin: "hook", text: c.args, cwd: input.cwd || process.cwd(), deadline: HOOK_TIMEOUT_MS });
  const { stdout, stderr } = reportOf(result);
  return `[pm-spawn] ${result.ok ? "started" : "refused or not confirmed"}\n${stdout}${stderr}`.trimEnd();
}

async function main() {
  const r = readHookInput();
  if (r.kind !== "ok" || !r.input || typeof r.input.prompt !== "string") return;
  let note;
  try {
    note = await contextFor(r.input);
  } catch (e) {
    note = `[pm-spawn] failed (${e.code || e.name}): whether a session was started is unknown. Ask the user to check \`claude agents\` before typing /pm-spawn again.`;
  }
  if (note) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: note } }));
}

main().catch(() => {}).then(() => { process.exitCode = 0; });
