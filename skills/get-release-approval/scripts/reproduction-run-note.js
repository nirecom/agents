#!/usr/bin/env node
"use strict";
// skills/get-release-approval/scripts/reproduction-run-note.js — #3229 S9 (security review C-b).
// Usage: node reproduction-run-note.js --session <sid>
// Reads the LAST `## Reproduction run` entry of <WORKFLOW_PLANS_DIR>/<sid>-reproduction-evidence.md
// (the format bin/workflow/reproduction-evidence cmdRun writes) and prints, for the user at release:
//   EXIT_CODE=<n>        (`unknown` when no entry or no exit line can be read)
//   STDOUT_TAIL=<last 5 stdout lines joined by " | ", control characters replaced by spaces>
// Parsing is fence-aware: a fence closes only on a line of exactly its own backtick run, so recorded
// output can never forge a record header, an exit line or the end of its own block. Always exit 0.

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "..");
const TAIL_LINES = 5;
const FENCE_RE = /^(`{3,})$/;
const LINE_SEPS = String.fromCharCode(0x2028, 0x2029);
const CONTROL_RE = new RegExp(`[\\x00-\\x1f\\x7f-\\x9f${LINE_SEPS}]`, "g");

function lastRun(text) {
  let run = null;
  let section = "";
  let fence = "";
  let block = null;
  for (const raw of String(text).split("\n")) {
    if (fence) {
      if (raw.replace(/\r$/, "") === fence) {
        if (block && section === "stdout" && run.stdout === null) run.stdout = block;
        fence = ""; block = null;
      } else if (block) {
        block.push(raw);
      }
      continue;
    }
    const line = raw.replace(/\r$/, "");
    const open = FENCE_RE.exec(line);
    if (open) { fence = open[1]; block = run ? [] : null; continue; }
    if (line.startsWith("## Reproduction run ")) { run = { exitCode: null, stdout: null }; section = ""; continue; }
    if (!run) continue;
    const exit = /^- exit_code: (\d+)$/.exec(line);
    if (exit && section === "" && run.exitCode === null) { run.exitCode = exit[1]; continue; }
    const sub = /^### (\S+)$/.exec(line);
    if (sub) section = sub[1];
  }
  return run;
}

function main() {
  const i = process.argv.indexOf("--session");
  const sid = i > 0 ? process.argv[i + 1] : "";
  if (!/^[A-Za-z0-9_-]+$/.test(sid || "")) { process.stderr.write("Usage: reproduction-run-note.js --session <sid>\n"); process.exit(2); }
  let run = null;
  try {
    const dir = require(path.join(ROOT, "hooks", "lib", "workflow-plans-dir")).getWorkflowPlansDir();
    run = lastRun(fs.readFileSync(path.join(dir, `${sid}-reproduction-evidence.md`), "utf8"));
  } catch (_) { run = null; }
  const tail = ((run && run.stdout) || []).slice(-TAIL_LINES).map((l) => l.replace(CONTROL_RE, " "));
  process.stdout.write(`EXIT_CODE=${(run && run.exitCode) || "unknown"}\nSTDOUT_TAIL=${tail.join(" | ")}\n`);
}

if (require.main === module) main();
module.exports = { lastRun };
