#!/usr/bin/env node
"use strict";
// Stop hook: hand alert mode supervisor findings to the model after session completion
// when bin/session-close-render-sc7.js did not run (or when the hook fires before session-close).
// Fires only when neither findings_surfaced_at nor findings_sent_to_model_at is set and
// alert mode has completed (or is in the #961 stale-pending state). Emits
// additionalContext only (model-facing) — never blocks — so it records
// findings_sent_to_model_at, never findings_surfaced_at, which session close owns (#2919).

const path = require("path");
const { readHookInput } = require("./lib/read-stdin");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..");

if (require.main === module) {
  const r = readHookInput();
  if (r.kind !== "ok") process.exit(0);
  const input = r.input;

  if (input.stop_hook_active === true) process.exit(0);

  let resolveSessionId, readState, writeAlertState, getStatePath;
  let formatLayer2Findings;

  try {
    ({ resolveSessionId } = require("./workflow-state"));
    ({ readState, writeAlertState, getStatePath } = require("./lib/supervisor-state-writer"));
    ({ formatLayer2Findings } = require("./lib/supervisor-findings-render"));
  } catch (_) {
    process.exit(0);
  }

  try {
    let sessionId = null;
    try {
      sessionId = resolveSessionId({
        sessionIdFromInput: input.session_id,
        transcriptPath: input.transcript_path,
      });
    } catch (_) {}
    if (!sessionId) process.exit(0);

    // Quiet layer (#1607): exit BEFORE findings_sent_to_model_at is written, so the
    // findings are not consumed and resurface once the session resumes. fail-open.
    try {
      const { isNextStepPaused, isWorkflowOff } = require("./lib/session-markers");
      if (isNextStepPaused(sessionId) || isWorkflowOff(sessionId)) process.exit(0);
    } catch (_) { /* fail-open */ }

    const effectiveSid = sessionId;

    const state = readState(effectiveSid);
    if (!state) process.exit(0);

    const al = state.alert;
    if (!al || !Array.isArray(al.findings) || al.findings.length === 0) process.exit(0);

    // Gate 1: not yet shown to the user nor handed to the model
    if (al.findings_surfaced_at != null || al.findings_sent_to_model_at != null) process.exit(0);

    // Gate 2: alert mode has completed or is in #961 stale-pending state
    const phase = al.alert_phase;
    const isCompleted =
      phase === "done" ||
      phase === "paused" ||
      phase === "closed" ||
      (phase === "pending" && al.last_run_at != null);
    if (!isCompleted) process.exit(0);

    // Gate 3: renderer has content
    const supervisorPath = path.join(SCRIPT_CHECKOUT_ROOT, "agents", "supervisor.md");
    const stateFilePath = getStatePath(effectiveSid);

    const rendered = formatLayer2Findings(al.findings, {
      sessionId,
      workflowSessionId: null,
      supervisorPath,
      stateFilePath,
      actionableOnly: true,
    });
    if (!rendered) process.exit(0);

    // Emit first so stdout delivery is proven before marking state
    process.stdout.write(JSON.stringify({ additionalContext: rendered }) + "\n");

    // Mark sent to the model (best effort — fail-open; hook may re-send on next Stop if write fails)
    try {
      const ok = writeAlertState(effectiveSid, { findings_sent_to_model_at: new Date().toISOString() });
      void ok; // fail-open: acceptable if state write fails
    } catch (_) {}

    process.exit(0);
  } catch (_) {
    // Fail-open: never block on own errors
    process.exit(0);
  }
}
