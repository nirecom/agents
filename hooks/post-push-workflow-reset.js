#!/usr/bin/env node
// Claude Code UserPromptSubmit hook: detect post-push workflow boundary.
//
// Purpose: When a `git push` completes successfully, workflow-mark.js records
// the pushed HEAD SHA as `last_pushed_sha` in the session's workflow state.
// On the next user prompt, this hook checks whether HEAD still equals
// last_pushed_sha. If so, the user is likely starting a new task — reset the
// workflow to `branching_complete` (force fresh branch/worktree creation).
// This is the "push milestone" detector only; sibling-session detection belongs
// to AGENT_AUTO_BRANCH enforcement via auto-branch-guard.js.

const fs = require("fs");
const { execSync } = require("child_process");
const {
  resolveSessionId,
  readState,
  markStep,
  clearLastPushedSha,
} = require("./workflow-state");
const { resolveRepoCwd } = require("./lib/path-normalize");

// Load the settings .env into process.env (existing env wins)
try { require("./lib/load-env").loadDefaultEnv(); } catch (e) { /* fail-open */ }

const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

let sessionId;
let parsedInput = null;
const hookInput = readHookInput();
if (hookInput.kind !== "ok") {
  try {
    fs.writeSync(2, readFailOpenDiagnostic("post-push-workflow-reset", hookInput, "session id from env fallback") + "\n");
  } catch (e) {}
}
try {
  if (hookInput.kind === "ok") parsedInput = hookInput.input;
  sessionId = parsedInput.session_id || resolveSessionId();
} catch (e) {
  sessionId = resolveSessionId();
}

if (!sessionId) {
  console.log(JSON.stringify({}));
  process.exit(0);
}

let additionalContext;

try {
  const state = readState(sessionId);
  if (state && state.last_pushed_sha) {
    // Use the same cwd resolution as workflow-mark.js so write/read see the same repo.
    // Note: parsedInput is the UserPromptSubmit stdin (no `command` field).
    const repoCwd = resolveRepoCwd({
      input: parsedInput,
      stateCwd: state.cwd,
    });
    let head = null;
    try {
      head = execSync("git rev-parse HEAD", { cwd: repoCwd, encoding: "utf8", timeout: 2000, windowsHide: true }).trim();
    } catch (e) {
      head = null;
    }
    if (head && head === state.last_pushed_sha) {
      // #2527: post-push lets navigation keep a delivered session past branching_complete.
      try {
        markStep(sessionId, "branching_complete", "pending", { reset_reason: "post-push" },
          { reentry: { cause: "reset", prefix: "delivery", origin: "post-push" } });
      } catch (e) {}
      try { clearLastPushedSha(sessionId); } catch (e) {}
      additionalContext =
        "Push boundary detected: HEAD matches last pushed SHA.\n" +
        "Workflow reset to branching_complete — re-evaluate branch/worktree before next commit.";
    }
  }
} catch (e) {
  // Fail-open
}

// UserPromptSubmit hook contract requires nesting additionalContext under
// hookSpecificOutput (see Claude Code docs / scan-inbound.js).
const out = additionalContext
  ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } }
  : {};
console.log(JSON.stringify(out));
