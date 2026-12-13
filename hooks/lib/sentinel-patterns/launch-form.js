"use strict";
// hooks/lib/sentinel-patterns/launch-form.js — the launch-form check shared by every workflow sentinel (#3262).
// A sentinel takes effect only when a command tool (Bash / runInTerminal / runCommands) echoes it; their own
// form checks own those calls. Any other shell tool (tool-command-text.js SHELL_TOOL_NAMES) escapes the
// permissions.ask rows and workflow-mark, so a call from one carrying a complete sentinel token is refused.

const { isCommandTool, isShellTool } = require("../tool-command-text");

// A complete token: the prefix, a name (a reentry step suffix is lowercase), an optional body, then `>>`.
const COMPLETE_TOKEN_RE = /<<WORKFLOW_[A-Za-z0-9_]+(?::[^\r\n]*?)?>>/;

// nonCommandShellViolation(toolName, toolInput) -> string | null — the refusal reason for a non-command
// shell tool whose command carries a complete workflow sentinel token; null for every other call.
function nonCommandShellViolation(toolName, toolInput) {
  if (!isShellTool(toolName) || isCommandTool(toolName)) return null;
  if (!toolInput || typeof toolInput !== "object") return null;
  const command = toolInput.command;
  if (typeof command !== "string") return null;
  const token = command.match(COMPLETE_TOKEN_RE);
  if (!token) return null;
  const name = token[0].slice(2).split(/[:>]/)[0];
  return `${name} cannot be emitted through ${toolName}: a workflow sentinel takes effect only when the Bash tool echoes it. ` +
    "Fix: re-emit the same sentinel as a standalone echo in its own Bash call.";
}

module.exports = { nonCommandShellViolation };
