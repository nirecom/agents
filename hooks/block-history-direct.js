#!/usr/bin/env node
// PreToolUse hook: block direct writes to the append-only document family
// (see hooks/lib/history-path-check.js for the protected set) through the
// tool-write path and the shell path. These files must be modified via the
// `doc-append` CLI. Unreadable stdin blocks; other error paths approve.
// Registration contract: settings.json must register this hook in BOTH
// "Edit|Write|MultiEdit|editFiles" and "Bash|runInTerminal|runCommands"
// PreToolUse matcher groups (pinned by
// tests/hooks/feature-1611-append-only-archive-guard.sh T1-R).
"use strict";
const fs = require("fs");
// Detection lives in hooks/lib/history-path-check.js.
const { isProtectedPath, bashHitsProtected } = require("./lib/history-path-check");
const { isCommandTool } = require("./lib/tool-command-text");
const { scannableCommandListOf } = require("./lib/scannable-command-list");
const { readHookInput, readFailureReason, readFailOpenDiagnostic } = require("./lib/read-stdin");

const HOOK_NAME = "block-history-direct";

const output = require("./lib/permission-decision-output");

// Set once stdin parses; approve() is guarded by it (#3262: none when unread or ask-protected).
let hookInput;
function approve() { console.log(JSON.stringify(output.approve({ input: hookInput }))); process.exit(0); }
function block(reason) { console.log(JSON.stringify({ decision: "block", reason })); process.exit(0); }

// Shared by both dispatch lanes (CPR-ORTH): a protected hit blocks UNLESS the
// calling session has an active WORKFLOW_ENFORCE_WORKFLOW_OFF /
// WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY marker (<workflowDir>/<sid>.workflow-off),
// in which case it approves instead —
// after writing a stderr notice so the bypass is never silent. Only ever
// called once a hit has actually been detected, so a non-hit never reaches
// (and never logs via) this path.
function blockOrBypass(sid) {
  try {
    const { isWorkflowOff, workflowOffNoticeText } = require("./lib/session-markers");
    if (isWorkflowOff(sid)) {
      process.stderr.write(workflowOffNoticeText("block-history-direct", sid) + "\n");
      approve();
    }
  } catch (_e) {
    // require() or the marker check itself threw — a confirmed protected hit
    // must still block; do not let a dependency failure fail this open.
  }
  block(BLOCK_MSG);
}

const BLOCK_MSG =
  "Direct writes to the append-only document family (canonical docs/history.md and " +
  "CHANGELOG.md, plus their rotated archives under docs/history/, changelog/ and " +
  "docs/changelog/) are blocked. Use the `doc-append` CLI to add entries, or " +
  "`uv run bin/doc-rotate.py` to archive them. See rules/docs/history.md for usage.";

const r = readHookInput();
if (r.kind === "read-error") block(readFailureReason(HOOK_NAME, r.error));
if (r.kind === "json-invalid") {
  try { fs.writeSync(2, readFailOpenDiagnostic(HOOK_NAME, r, "check skipped") + "\n"); } catch (_) {}
  approve();
}
const input = r.input;
hookInput = input;
if (!input || typeof input !== "object") approve();

const toolName = input.tool_name;
const toolInput = input.tool_input || {};
const sid = input.session_id;

if (isCommandTool(toolName)) {
  if (scannableCommandListOf(toolName, toolInput).some((cmd) => bashHitsProtected(cmd))) blockOrBypass(sid);
}

switch (toolName) {
  case "Edit":
  case "Write":
  case "MultiEdit":
  case "editFiles":
    if (isProtectedPath(toolInput.file_path)) blockOrBypass(sid);
    break;
  default:
    break;
}

approve();
