"use strict";
// close-marks.js — may pre_final_report_gate and final_report be marked complete (#3382)?
// checkCloseMarks(sid) is asked by bin/session-close-complete.js, the only writer of the two marks:
// both bodies shown, the remaining steps run, the earlier steps settled. Nothing is saved or declared by the
// model; every answer comes from the registrations, the transcript and the state.

const { runsCli } = require("../../lib/workflow-driver-commands");
const { isAfter } = require("../../lib/verbatim-display/match");
const { REPORT_KIND, FINDINGS_KIND } = require("../../lib/verbatim-display/registry");
const { queryDisplay, cycleStart, cliInput, readSince } = require("../../lib/verbatim-display/query");
const { findingsState } = require("../../lib/verbatim-display/findings-state");

const { CLOSE_CLI, unfinishedBeforeFinalReport } = require("./release-steps");

const OWN_CALL_WAIT_MS = 3000;
const POLL_MS = 250;
const SHELL_TOOLS = ["Bash", "PowerShell"];

const REMAINING_STEPS = [
  { cli: "pm-notify", match: { subcommand: "close" }, command: () => 'node "$AGENTS_MAIN_ROOT/bin/pm-notify" close' },
  { cli: "pm-instructions", match: { option: ["--timing", "after-final-report"] },
    command: () => 'node "$AGENTS_MAIN_ROOT/bin/pm-instructions" --timing after-final-report' },
  { cli: "worktree-notes-triage.js", match: { subcommand: "resolve", option: ["--caller", "session-close"] },
    command: (sid) => `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller session-close --session-id "${sid}"` },
];

const itemsOf = (e) => (e.message && Array.isArray(e.message.content) ? e.message.content.filter(Boolean) : []);

function shellCalls(entries) {
  const calls = new Map();
  for (const e of entries.filter((x) => x && x.isSidechain !== true)) {
    for (const it of itemsOf(e)) {
      if (it.type === "tool_use" && SHELL_TOOLS.includes(it.name) && it.input) calls.set(it.id, { command: it.input.command, result: null });
      if (it.type === "tool_result" && calls.has(it.tool_use_id)) calls.get(it.tool_use_id).result = it;
    }
  }
  return [...calls.values()];
}

// A call refused by a hook or by the user has an error text of another form.
function ranToItsEnd({ result }) {
  if (!result) return false;
  if (result.is_error !== true) return true;
  const text = Array.isArray(result.content) ? result.content.map((c) => (c && c.text) || "").join("") : result.content;
  return /^Exit code \d+/.test(String(text || ""));
}

const isOwnOpenCall = (c) => !c.result && runsCli(c.command, CLOSE_CLI);

function hasOpenNotification(sid) {
  const { OPEN_RESULTS } = require("../../../bin/lib/pm-notify/common");
  const state = require("../state-io").readState(sid);
  const notes = state && Array.isArray(state.pm_notifications) ? state.pm_notifications : [];
  return notes.some((n) => n && OPEN_RESULTS.includes(n.result));
}

function displayProblems(sid) {
  const redisplay = (kind) => `print the registered ${kind} body as your last message and end the turn ` +
    `(to read it again: node "$AGENTS_MAIN_ROOT/bin/verbatim-display" status --session ${sid} --kind ${kind})`;
  const hard = [];
  const late = [];
  const report = queryDisplay(sid, REPORT_KIND).status;
  if (report === "none") hard.push("no Final Report is registered for this workflow; run /session-close from its rendering step");
  if (report === "unshown") late.push(redisplay(REPORT_KIND));
  const findings = queryDisplay(sid, FINDINGS_KIND).status;
  const owed = findingsState(sid);
  if (owed === "unreadable") hard.push("the supervisor state cannot be read; launch the supervisor agent to write it again");
  if (findings === "none" && owed === "owed") hard.push(`supervisor findings are not rendered: node "$AGENTS_MAIN_ROOT/bin/session-close-render-sc7.js" --session ${sid}`);
  if (findings === "unshown") late.push(redisplay(FINDINGS_KIND));
  return { hard, late };
}

// The calls since the first report of this cycle; null when the transcript cannot be judged.
function callsSinceReport(sid) {
  const input = cliInput(sid);
  if (!input) return null;
  const [first] = queryDisplay(sid, REPORT_KIND).entries;
  const start = cycleStart(sid);
  const since = first ? first.registered_at : new Date(Number.isFinite(start) ? start : 0).toISOString();
  const tail = readSince(input, since);
  if (tail.undecidable || tail.entries.length === 0) return null;
  return shellCalls(tail.entries.filter((e) => isAfter(e, since)));
}

function remainingProblems(sid, calls) {
  return REMAINING_STEPS
    .filter((s) => !calls.some((c) => ranToItsEnd(c) && runsCli(c.command, s.cli, s.match)) ||
      (s.cli === "pm-notify" && hasOpenNotification(sid)))
    .map((s) => `run the remaining step: ${s.command(sid)}`);
}

function problemsNow(sid) {
  const { hard, late } = displayProblems(sid);
  const calls = callsSinceReport(sid);
  return { hard, late: calls ? late.concat(remainingProblems(sid, calls)) : [], ownCall: Boolean(calls) && calls.some(isOwnOpenCall) };
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// checkCloseMarks(sid) -> [problem], empty when both marks may be written. What the transcript lacks counts only
// once the transcript holds the CLI's own open call: until then it may just be written late.
function checkCloseMarks(sid) {
  const open = unfinishedBeforeFinalReport(sid);
  const earlier = open ? [`${open} is not settled, so the workflow is not finished`] : [];
  const deadline = Date.now() + OWN_CALL_WAIT_MS;
  let now = problemsNow(sid);
  while (now.late.length > 0 && !now.ownCall && Date.now() < deadline) {
    sleep(POLL_MS);
    now = problemsNow(sid);
  }
  return earlier.concat(now.hard, now.ownCall ? now.late : []);
}

module.exports = { checkCloseMarks };
