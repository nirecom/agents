#!/usr/bin/env node
"use strict";
// PreToolUse hook of the automatic session handover (#3334): keeps the session-upstream from beginning the next step and
// the session-downstream from working too early. Silent on any failure of its own; never emits allow.
// Exit for both: the ask sentinel WORKFLOW_SESSION_HANDOVER_SKIPPED.

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { armDecisionTimeLimit } = require("./lib/decision-time-limit");

// decide(input, {now}?) -> {deny: <text>} | null.
function decide(input, deps) {
  const sid = input && input.session_id;
  if (typeof sid !== "string" || !sid) return null;
  const o = { nowMs: deps && deps.now ? deps.now() : Date.now() };
  for (const side of ["downstream", "upstream"]) {
    try {
      const deny = require(`./gate-session-handover/${side}`)[side](input, o);
      if (deny) return { deny };
    } catch { /* an unreadable record must not stop the session */ }
  }
  return null;
}

function main() {
  const read = readHookInput();
  armDecisionTimeLimit({ hookName: "gate-session-handover" });
  if (read.kind !== "ok") {
    try { fs.writeSync(2, readFailOpenDiagnostic("gate-session-handover", read, "gate skipped") + "\n"); } catch { /* nowhere to say it */ }
    return;
  }
  const out = decide(read.input);
  if (!out) return;
  process.stdout.write(JSON.stringify({
    decision: "block",
    reason: out.deny,
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: out.deny },
  }) + "\n");
}

if (require.main === module) {
  try { main(); } catch { /* fail-open */ }
}

module.exports = { decide };
