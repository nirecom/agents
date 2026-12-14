#!/usr/bin/env node
// PostToolUse hook (Bash): when `gh pr create` succeeds, show the PR's URL line
// `pr: <url> (#<N> <headSha7>)` (hooks/lib/pr-link.js) in additionalContext and systemMessage, and
// record the user_verification presentation with writer pr-create (#2935 S11). It replaces
// pr-created-open.js: no browser is opened. The record awaits no sentinel while user_verification is
// not the current member (the commit-push turn), so it forms no receipt there (R1).
// Fast-fail chain: not Bash -> command lacks "gh pr create" -> non-zero exit -> no PR URL in stdout ->
// silent no-op. Fail-open everywhere: hook errors never block the workflow.
"use strict";

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

function noopExit() { process.stdout.write(""); process.exit(0); }

function main() {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try { fs.writeSync(2, readFailOpenDiagnostic("pr-created-link", r, "PR presentation not recorded") + "\n"); } catch (_) {}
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
  const res = PRL.presentPr({ sid, cwd, url, writer: "pr-create" });
  const text = res.ok ? res.line : `[pr-created] ${url} (${res.reason})`;
  process.stdout.write(JSON.stringify({
    systemMessage: text,
    hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text },
  }));
  process.exit(0);
}

if (require.main === module) {
  try { main(); } catch (_) { noopExit(); }
}
