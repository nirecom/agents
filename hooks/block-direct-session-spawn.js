#!/usr/bin/env node
// PreToolUse hook (matcher Bash|runInTerminal|runCommands|PowerShell|Monitor, #3380): deny the model a background
// session started around the spawn commands, which hold the host limit and the user-only rule of PM sessions.
// Denied: `claude --bg`, `pm-spawn` (direct or `node …/bin/pm-spawn`), and a `/pm-spawn` prompt given to another claude.
// Fail-open: a mention, a line that cannot be parsed and unreadable input pass; the limit also holds in the census.
"use strict";

const { readHookInput } = require("./lib/read-stdin");
const { deny } = require("./lib/permission-decision-output");
const { scannableCommandListOf } = require("./lib/scannable-command-list");
const { logicalLines } = require("./lib/interpreter-inline-body");
const { parse, resolveEffectiveSegment } = require("./lib/command-ir");

const TOOLS = new Set(["Bash", "runInTerminal", "runCommands", "PowerShell", "Monitor"]);
const BACKGROUND = new Set(["--bg", "--background"]);
const PM_SPAWN_FILE = /(?:^|[\\/])bin[\\/]pm-spawn$/;
const PM_SPAWN_PROMPT = /^\s*\/(?:[\w-]+:)?pm-spawn(?![\w-])/i;

const WF_TEXT = "Start a workflow session with `wf-spawn <issues>`: it keeps the host's session limit, which a direct `claude --bg` goes around.";
const PM_TEXT = "Only the user starts a PM session: ask the user to type `/pm-spawn <name> [issues] [theme]`.";

function commandName(cmd0) {
  const name = cmd0.split(/[\\/]/).pop().replace(/\.(?:exe|cmd|ps1)$/i, "");
  return process.platform === "win32" ? name.toLowerCase() : name;
}

function denialOf(segment) {
  const { cmd0, argv = [] } = segment;
  const name = commandName(cmd0);
  if (name === "pm-spawn") return PM_TEXT;
  if (name === "node") return PM_SPAWN_FILE.test(argv.find((a) => !a.startsWith("-")) || "") ? PM_TEXT : null;
  if (name !== "claude") return null;
  if (argv.some((a) => PM_SPAWN_PROMPT.test(a))) return PM_TEXT;
  return argv.some((a) => BACKGROUND.has(a)) ? WF_TEXT : null;
}

// decide(input) -> the deny output, or null to let the call through.
function decide(input) {
  if (!input || !TOOLS.has(input.tool_name)) return null;
  for (const command of scannableCommandListOf(input.tool_name, input.tool_input)) {
    const text = input.tool_name === "PowerShell" ? command.replace(/`\r?\n/g, " ") : command;
    for (const line of logicalLines(text)) {
      const ir = parse(line);
      if (ir.parseFailure) continue;
      for (const segment of ir.segments) {
        const effective = resolveEffectiveSegment(segment);
        const why = effective && denialOf(effective);
        if (why) return deny(`${why} (Hook: block-direct-session-spawn.js)`);
      }
    }
  }
  return null;
}

if (require.main === module) {
  let out = null;
  try {
    const r = readHookInput();
    if (r.kind === "ok") out = decide(r.input);
  } catch { /* fail-open, see the header */ }
  if (out) process.stdout.write(JSON.stringify(out));
  process.exitCode = 0;
}

module.exports = { decide };
