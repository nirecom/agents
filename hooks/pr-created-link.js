#!/usr/bin/env node
// PostToolUse hook (Bash): when `gh pr create` succeeds, show the PR's URL line
// `pr: <url> (#<N> <headSha7>)` (hooks/lib/pr-link.js) in systemMessage and, with an instruction to
// write it as the reply's own last line, in additionalContext (bare URL plus reason on failure).
// Fast-fail chain: not Bash -> command lacks "gh pr create" -> non-zero exit -> no PR URL in stdout ->
// silent no-op. Fail-open everywhere: hook errors never block the workflow.
"use strict";

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

function noopExit() { process.stdout.write(""); process.exit(0); }

// The VS Code UI does not show a PostToolUse systemMessage, so the model writes the line in its reply.
const REPLY_DUTY = "Write the line above as-is, on a line of its own, as the last line of your reply so the user can open the PR; do not repeat it in later turns.";

// modelContext(res, url) -> additionalContext: the pr: line (or, on failure, the bare URL) alone on
// its own line, the failure reason on another line, then the reply instruction.
function modelContext(res, url) {
  if (res.ok) return ["[pr-link] Pull request created:", res.line, REPLY_DUTY].join("\n");
  return ["[pr-link] Pull request created; its head could not be read:", url, REPLY_DUTY, `Reason: ${res.reason}`].join("\n");
}

function main() {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try { fs.writeSync(2, readFailOpenDiagnostic("pr-created-link", r, "PR line not shown") + "\n"); } catch (_) {}
    noopExit();
  }
  const input = r.input;
  if (input.tool_name !== "Bash") noopExit();
  const command = (input.tool_input && input.tool_input.command) || "";
  if (typeof command !== "string" || !command.includes("gh pr create")) noopExit();
  const resp = input.tool_response || {};
  const exitCode = resp.exit_code ?? resp.exitCode ?? (resp.success === false ? 1 : 0);
  if (exitCode !== 0) noopExit();

  const PRL = require("./lib/pr-link");
  const url = PRL.urlInText(String(resp.stdout || ""));
  if (!url) noopExit();
  let sid = null;
  try {
    sid = require("./workflow-state").resolveSessionId({ sessionIdFromInput: input.session_id, transcriptPath: input.transcript_path });
  } catch (_) { /* presentPr reports the missing session */ }
  const cwd = (input.tool_input && input.tool_input.cwd) || input.cwd;
  const res = PRL.presentPr({ sid, cwd, url });
  const text = res.ok ? res.line : `[pr-created] ${url} (${res.reason})`;
  process.stdout.write(JSON.stringify({
    systemMessage: text,
    hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: modelContext(res, url) },
  }));
  process.exit(0);
}

if (require.main === module) {
  try { main(); } catch (_) { noopExit(); }
}
