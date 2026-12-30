#!/usr/bin/env node
"use strict";
// bin/session-close-complete.js --session <sid> — the last step of /session-close (#3382), and the only writer of
// pre_final_report_gate and final_report: both go out in one write, after close-marks.js found nothing missing.
// Exit: 0 both marks complete | 3 something is missing, nothing written | 1 usage, or the state cannot be written.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("../hooks/lib/limited-child-process");
const { SESSION_ID_VALID_RE, readState, isSettledStatus } = require("../hooks/workflow-state/state-io");
const { controlPath } = require("../hooks/workflow-state/state-io/control-dir");
const { CLOSE_MARKS } = require("../hooks/workflow-state/record-step-verdict/release-steps");
const { TWO_EXITS_TEXT, isWorkflowEnded } = require("../hooks/lib/workflow-exits");
const { FINDINGS_KIND } = require("../hooks/lib/verbatim-display/registry");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..");
const STEP_TIMEOUT_MS = 60000;
const NAME = "session-close-complete";

const fwd = (...parts) => path.join(SCRIPT_CHECKOUT_ROOT, ...parts).replace(/\\/g, "/");
const say = (text) => process.stderr.write(`${NAME}: ${text}\n`);

// advisory(label, program, args) — runs one step of the close; a failure is told on stderr and never stops the marks.
function advisory(label, program, args) {
  const r = spawnSync(program, args, { encoding: "utf8", timeout: STEP_TIMEOUT_MS, windowsHide: true });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error || r.status !== 0) say(`${label} failed (${r.error ? r.error.message : `exit ${r.status}`})`);
  return r.stdout || "";
}

function notesBackupPath(sid) {
  try {
    return JSON.parse(fs.readFileSync(controlPath(sid, "final-report-env.json"), "utf8")).NOTES_BACKUP_PATH || "";
  } catch (_) {
    return "";
  }
}

function markFindingsSurfaced(sid) {
  const { findingsState } = require("../hooks/lib/verbatim-display/findings-state");
  const { queryDisplay } = require("../hooks/lib/verbatim-display/query");
  if (findingsState(sid) !== "owed" || queryDisplay(sid, FINDINGS_KIND).status !== "shown") return;
  advisory("recording the findings as surfaced", process.execPath, [fwd("bin", "supervisor-write-alert"), "--session-id", sid, "--mark-findings-surfaced"]);
}

function runOwnSteps(sid) {
  const script = (name) => fwd("skills", "session-close", "scripts", name);
  const notes = notesBackupPath(sid);
  advisory("closing the review phases", "bash", [script("settle-alert-phase.sh"), sid, ...(notes ? [notes] : [])]);
  markFindingsSurfaced(sid);
  const moved = advisory("relocating the session state", "bash", [script("relocate-session-state.sh"), sid]);
  if (/RELOCATE_FAILED/.test(moved)) say(`the session state was not relocated: ${moved.trim()}`);
  advisory("folding the progress files", "bash", [script("migrate-own-session-chain.sh"), sid]);
}

const openMarks = (state) => CLOSE_MARKS.filter((s) => !isSettledStatus((((state && state.steps) || {})[s] || {}).status));

function writeMarks(sid) {
  const { appendEvents } = require("../hooks/workflow-state/state-io/events");
  appendEvents(sid, (_events, projected) => openMarks(projected)
    .map((step) => ({ kind: "step_status", step, status: "complete", provenance: "observed", origin: NAME })));
}

function main(argv) {
  const sid = argv[1] || "";
  if (argv.length !== 2 || argv[0] !== "--session" || !SESSION_ID_VALID_RE.test(sid)) {
    process.stderr.write(`usage: ${NAME}.js --session <sid>\n`);
    return 1;
  }
  const state = readState(sid);
  if (!state) {
    say(`no workflow state can be read for ${sid}`);
    return 1;
  }
  if (openMarks(state).length > 0) {
    const missing = isWorkflowEnded(sid) ? [] : require("../hooks/workflow-state/record-step-verdict/close-marks").checkCloseMarks(sid);
    if (missing.length > 0) {
      say(`the close is not finished; nothing was recorded.\n${missing.map((m) => `- ${m}`).join("\n")}\n` +
        `Then run this command again: node "$AGENTS_MAIN_ROOT/bin/${NAME}.js" --session ${sid}\n${TWO_EXITS_TEXT}`);
      return 3;
    }
    runOwnSteps(sid);
    try {
      writeMarks(sid);
    } catch (e) {
      say(`the two marks were not recorded: ${e.message}`);
      return 1;
    }
  }
  process.stdout.write("CLOSED=1\n");
  return 0;
}

process.exitCode = main(process.argv.slice(2));
