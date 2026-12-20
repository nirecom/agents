#!/usr/bin/env node
"use strict";
// Claude Code UserPromptSubmit / PostToolUse (matcher "") hook (#2731 R1, #3228 S7/S8, #3056): re-inject the
// CONV_LANG directive during long autonomous stretches and, for a PM session, the PM instructions + QCD-KPI
// block once after a compaction (`once`). The call count, the English-reply correction and pendingOnce live in
// lib/directive-ledger.js (#3280); this file only names the payloads. Frequency and its reasons:
// docs/architecture/claude-code/lang-directives.md.
//
// Fail-open: any error → emit {} and exit 0.

const { readHookInput } = require("./lib/read-stdin");
const { run } = require("./lib/periodic-reinject");

// The "pm" once payload covers every role the duties exist for (a PM, or a workflow session whose closes issue a
// PM owns, #3056 p3); a PM's duties go through the continuation queue, which "pm-cont" drains one chunk per event.
// active() runs only while "pm" is pending, and the role is resolved once, in render (null when no role applies).
const PAYLOADS = [
  {
    name: "conv-lang",
    active: () => !!require("./lib/conv-lang").getConvLangInjection(),
    render: () => require("./lib/conv-lang").getConvLangInjection(),
  },
  {
    name: "pm",
    once: true,
    active: () => true,
    // false drops the pending name without output: the duties went to the queue (""), or no role applies (null).
    render: (sid) => {
      const text = require("./lib/pm-instructions/delivery").onceText(sid);
      return text === "" || text === null ? false : text;
    },
  },
  {
    name: "pm-cont",
    queue: true,
    // A queued part a slot printed in its own event is skipped, so it reaches the context once (#3056 p3 S1-6);
    // the chunks are matched against the session's role and level now (R2).
    take: (sid) => require("./lib/pm-instructions/queue-role").take(sid),
  },
];

function quiet() {
  process.stdout.write("{}\n");
}

// isProbePrompt(input) -> true for a peer probe's UPS (#3056 p3 S6): that turn is the probe's, not the user's.
function isProbePrompt(input) {
  if (input.hook_event_name !== "UserPromptSubmit" || typeof input.prompt !== "string") return false;
  try { return require("./lib/peer-address/probe").isProbe(input.prompt); } catch { return false; }
}

function main() {
  const r = readHookInput();
  if (r.kind !== "ok" || isProbePrompt(r.input)) return quiet();
  const text = run(r.input, PAYLOADS);
  if (!text) return quiet();
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: r.input.hook_event_name, additionalContext: text } })}\n`);
}

try {
  main();
} catch (_e) {
  quiet();
}
