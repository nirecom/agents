#!/usr/bin/env node
// Claude Code PreToolUse hook (#2831 / #2295): refuse every issue filing issued through a
// shell tool outside /issue-create. Judgement: enforce-issue-create/classify.js.
// Design: docs/architecture/issue-create-dispatch.md.
"use strict";

const fs = require("fs");
const { readHookInput, readFailureReason, readFailOpenDiagnostic } = require("./lib/read-stdin");

const HOOK_NAME = "enforce-issue-create";
const SHELL_TOOLS = new Set(["Bash", "runInTerminal", "runCommands"]);

const r = readHookInput();
if (r.kind === "read-error") {
  process.stderr.write(readFailureReason(HOOK_NAME, r.error) + "\n");
  process.exit(2);
}
if (r.kind === "json-invalid") {
  try { fs.writeSync(2, readFailOpenDiagnostic(HOOK_NAME, r, "check skipped") + "\n"); } catch (_) { /* diagnostic only */ }
  process.exit(0);
}

require("./lib/decision-time-limit").armDecisionTimeLimit({ hookName: HOOK_NAME });

const parsed = r.input;
if (!parsed || !SHELL_TOOLS.has(parsed.tool_name)) process.exit(0);
if (require("./lib/session-markers").isWorkflowOff(parsed.session_id)) process.exit(0);

const input = parsed.tool_input || {};
const cmd = typeof input.command === "string" ? input.command
  : Array.isArray(input.commands) ? input.commands.filter((c) => typeof c === "string").join("\n") : "";

const verdict = require("./enforce-issue-create/classify").classifyCommand(cmd, parsed.session_id);
if (!verdict) process.exit(0);

process.stderr.write(require("./enforce-issue-create/message").blockMessage(verdict.reason));
try {
  require("./lib/supervisor-emit").reportBlock(HOOK_NAME, cmd, parsed.session_id, { reason: verdict.reason });
} catch (_) { /* fail-open: reporting never changes the verdict */ }
process.exit(2);
