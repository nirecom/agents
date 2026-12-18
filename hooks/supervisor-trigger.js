#!/usr/bin/env node
// PostToolUse hook (Bash matcher): EM Supervisor alert mode finding-presence gate.
// - If command is a scheduled-review escape-hatch (ENFORCE_*_OFF sentinel) and alert_armed_at
//   is not already set, set alert_armed_at = now (trigger alert review at Stop).
// - Emit a hookSpecificOutput.additionalContext advisory once per alert state while cumulative_severity is error.
// - Fail-open everywhere; never exit 2 (PostToolUse must not block).
"use strict";

const fs = require("fs");
// #2256 S5-a2: command-tool detection is centralized so runInTerminal/runCommands
// reach this advisory identically to Bash (SSOT: hooks/lib/tool-command-text.js).
const { isCommandTool } = require("./lib/tool-command-text");

const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

const ADVISORY_SIDECAR = "supervisor-trigger-advisory.json";
const ADVISORY_LOCK_WAIT_MS = 500;

function done(additionalContext) {
  if (additionalContext) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext } }) + "\n");
  }
  process.exit(0);
}

if (require.main === module) {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic("supervisor-trigger", r, "supervisor trigger skipped") + "\n");
    } catch (_) {}
    done();
  }
  const input = r.input;

  if (!isCommandTool(input.tool_name)) done();

  let resolveSessionId, isWorkflowOff, readState;
  try {
    ({ resolveSessionId } = require("./workflow-state"));
    ({ isWorkflowOff } = require("./lib/session-markers"));
    ({ readState } = require("./lib/supervisor-state-writer"));
  } catch (_) {
    done();
  }

  let sessionId = null;
  try {
    sessionId = resolveSessionId({
      sessionIdFromInput: input.session_id,
      transcriptPath: input.transcript_path,
    });
  } catch (_) {
    done();
  }
  if (!sessionId) done();

  try {
    if (isWorkflowOff(sessionId)) done();
  } catch (_) {
    done();
  }

  // Quiet layer (#1607): suppress the advisory while paused. done() emits no
  // additionalContext and writes no state — non-consuming. fail-open.
  try {
    const { isNextStepPaused } = require("./lib/session-markers");
    if (isNextStepPaused(sessionId)) done();
  } catch (_) { /* fail-open */ }

  let state = null;
  try {
    state = readState(sessionId);
  } catch (_) {
    state = null;
  }

  const alert = (state && state.alert) || {};
  const cumSev = alert.cumulative_severity == null ? null : alert.cumulative_severity;
  const findings = Array.isArray(alert.findings) ? alert.findings : [];
  const findingCount = findings.length;

  let advisory = null;
  if (shouldEmit(sessionId, cumSev === "error" ? `error|${alert.last_run_at}|${findingCount}` : null)) {
    try { advisory = formatAlertAdvisory(findingCount, input); } catch (_) { advisory = null; }
  }

  done(advisory);
}

// #3280 change 5: one advisory per alert state, not one per command; a lock failure emits (a duplicate is
// the smaller harm). A null key (not error) clears lastKey so the next error episode emits once more.
function shouldEmit(sessionId, key) {
  let r;
  try {
    const car = require("./lib/control-sidecar");
    // The common no-alert call takes no lock: there is nothing to clear.
    if (key === null && !(car.readSidecar(sessionId, ADVISORY_SIDECAR) || {}).lastKey) return false;
    r = car.updateSidecar(sessionId, ADVISORY_SIDECAR, (cur) => (
      key === null ? { patch: { lastKey: undefined }, result: { emit: false } }
        : cur.lastKey === key ? { patch: {}, result: { emit: false } }
          : { patch: { lastKey: key }, result: { emit: true } }), { lockWaitMs: ADVISORY_LOCK_WAIT_MS });
  } catch (_) { r = null; }
  return key !== null && (r === null || r.emit === true);
}

// The cumSev=error advisory, in the conversation language (#2699); on a main PostToolUse input the periodic
// reinject carries the directive instead (#3280). Without input (the registry) it is always prefixed.
function formatAlertAdvisory(findingCount, input) {
  const { withConvLangForToolCall } = require("./lib/conv-lang-tool-call");
  return withConvLangForToolCall(`[EM Supervisor] Alert mode has flagged a blocking concern (${findingCount} finding(s)). Review the next Stop turn — supervisor-guard.js will block.`, input);
}

module.exports = { formatAlertAdvisory };
