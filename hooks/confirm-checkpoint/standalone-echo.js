"use strict";
// hooks/confirm-checkpoint/standalone-echo.js — the shape gate shared by the CONFIRM_* and the
// USER_VERIFIED routes of confirm-checkpoint (#2935 C5): only a Bash command that is exactly the
// standalone anchored sentinel echo may move the presentation state to the dialog. Any other command
// that carries the sentinel (chained, piped, substituted, or one item of a runCommands list) is denied
// with the state unchanged, so the model reissues the echo alone.

const { standaloneEchoName } = require("../lib/confirm-sentinel");

function notStandaloneReason(name) {
  return `[confirm-plan] ${name} denied (not-standalone): issue the echo as a standalone command — the whole ` +
    `Bash command is exactly echo "<<WORKFLOW_${name}: <reason>>>" with nothing chained, piped, substituted ` +
    "or listed beside it; the presentation still counts, so reissue only the echo.";
}

// denyUnlessStandalone(command, name, sid, toolName) -> returns when command is the standalone echo of name
// issued through the Bash tool; otherwise records a notice finding, writes the PreToolUse deny and exits the
// process. Only Bash matches the settings.json permissions.ask row that shows the approval dialog, so any
// other command tool (runInTerminal, runCommands) must not move the state (#2935 C5).
function denyUnlessStandalone(command, name, sid, toolName) {
  if (toolName === "Bash" && standaloneEchoName(command) === name) return;
  if (sid) {
    try {
      require("../lib/supervisor-state-writer").appendFinding(sid, {
        categories: ["workflow"], severity: "notice", reporter: "confirm-checkpoint",
        detail: `confirm-checkpoint: ${name} denied (not-standalone) — the sentinel echo was not issued as a standalone command`,
      });
    } catch (_) { /* the finding is advisory */ }
  }
  let reason = notStandaloneReason(name);
  try { reason = require("../lib/conv-lang").withConvLang(reason); } catch (_) { /* the bare reason still denies */ }
  process.stdout.write(JSON.stringify({
    decision: "block",
    reason,
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  }));
  process.exit(0);
}

module.exports = { denyUnlessStandalone, notStandaloneReason };
