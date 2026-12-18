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

const PM_OPTS = { issues: [] };

const PAYLOADS = [
  {
    name: "conv-lang",
    active: () => !!require("./lib/conv-lang").getConvLangInjection(),
    render: () => require("./lib/conv-lang").getConvLangInjection(),
  },
  {
    name: "pm",
    once: true,
    active: (sid) => {
      try { return require("./lib/pm-instructions/role").resolveRole(sid, PM_OPTS).role === "pm"; } catch { return false; }
    },
    render: (sid) => require("./lib/pm-instructions/inject").getPmInstructionsInjection(sid, PM_OPTS),
  },
];

function quiet() {
  process.stdout.write("{}\n");
}

function main() {
  const r = readHookInput();
  if (r.kind !== "ok") return quiet();
  const text = run(r.input, PAYLOADS);
  if (!text) return quiet();
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: r.input.hook_event_name, additionalContext: text } })}\n`);
}

try {
  main();
} catch (_e) {
  quiet();
}
