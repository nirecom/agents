#!/usr/bin/env node
"use strict";
// Stop hook (#3382): runs supervisor-guard.js and then stop-verbatim-display-guard.js, so that one Stop gets at
// most one of their blocks. The supervisor's answer depends on counters it changes while deciding, so no hook
// running next to it could predict it. A guard that crashes or hangs leaves the other one working.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { readStdinText } = require("./lib/read-stdin");

const SUPERVISOR = { file: "supervisor-guard.js", timeout: 5000 };
const DISPLAY = { file: "stop-verbatim-display-guard.js", timeout: 8000 };

function lastJson(stdout) {
  try {
    const parsed = JSON.parse(stdout.trim().split("\n").pop());
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function runGuard({ file, timeout }, input) {
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], { input, timeout, encoding: "utf8", windowsHide: true });
  const answer = { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
  const ended = !r.error && (r.status === 0 || r.status === 2);
  if (!ended) answer.stderr += `\nstop-ranked-blockers: ${file} gave no answer (${r.error ? r.error.code || r.error.message : `exit ${r.status}`})`;
  const json = ended ? lastJson(answer.stdout) : {};
  return { ...answer, json, blocks: ended && (r.status === 2 || json.decision === "block") };
}

function respond({ stdout, stderr, status }) {
  if (stderr.trim()) fs.writeSync(2, stderr);
  if (stdout) fs.writeSync(1, stdout);
  process.exit(status);
}

const joined = (...texts) => texts.filter(Boolean).join("\n");
// supervisor-guard writes additionalContext at the top level, other guards inside hookSpecificOutput.
const contextOf = (json) => joined(json.additionalContext, (json.hookSpecificOutput || {}).additionalContext);

function merge(supervisor, display) {
  const { additionalContext: _context, ...out } = { ...supervisor, ...display };
  const systemMessage = joined(supervisor.systemMessage, display.systemMessage);
  if (systemMessage) out.systemMessage = systemMessage;
  const specific = { ...supervisor.hookSpecificOutput, ...display.hookSpecificOutput };
  const additionalContext = joined(contextOf(supervisor), contextOf(display));
  if (additionalContext) Object.assign(specific, { hookEventName: "Stop", additionalContext });
  if (Object.keys(specific).length > 0) out.hookSpecificOutput = specific;
  return out;
}

function main() {
  const read = readStdinText();
  const input = read.kind === "ok" ? read.text : "";
  const supervisor = runGuard(SUPERVISOR, input);
  if (supervisor.blocks) respond(supervisor);
  const display = runGuard(DISPLAY, input);
  const answer = merge(supervisor.json, display.json);
  respond({
    stdout: Object.keys(answer).length > 0 ? JSON.stringify(answer) + "\n" : "",
    stderr: supervisor.stderr + display.stderr,
    status: display.blocks ? 2 : 0,
  });
}

if (require.main === module) main();
