"use strict";
// pm-audit-wait.js (#3309) — the one condition for a plan audit run that still waits for its PM, and the one
// text every route shows for it. Reads only the audit state it is given: no owner lookup, no write.

const { inFlightRun } = require("./audit-ledger");
const { PRE_CONFIRM_PREFIX, TRIGGERS } = require("./audit-triggers");
const { destOfRun, isFallbackRun } = require("./pm-review-writer");
const { describeAcceptanceCommand, safeRunId } = require("./null-freshness/acceptance");

const PLAN_STEPS = TRIGGERS.filter((t) => t.kind === "pre-confirm").map((t) => t.step);
const STOPPED = "(bin/pr-link, a merge, /session-close)";
const RERUN_AFTER_WAIT = `Once the wait is over, rerun the command it stopped ${STOPPED}.`;
const RERUN_NOW = `If a command was stopped by a plan audit wait ${STOPPED}, rerun it now instead of ending the turn.`;

/** planStepOfCause(cause) -> the plan step of a `pre-confirm:<step>` cause, or null. */
function planStepOfCause(cause) {
  if (typeof cause !== "string" || !cause.startsWith(PRE_CONFIRM_PREFIX)) return null;
  const step = cause.slice(PRE_CONFIRM_PREFIX.length);
  return PLAN_STEPS.includes(step) ? step : null;
}

/** pmWaitRun(audit) -> {runId, step, dest, phase, trIds} of the run that waits for its PM, or null. */
function pmWaitRun(audit) {
  const run = inFlightRun(audit);
  const step = run ? planStepOfCause(run.cause) : null;
  if (!step) return null;
  const findings = Array.isArray(audit.findings) ? audit.findings : [];
  const dest = destOfRun(findings, run.run_id);
  if (!dest || isFallbackRun(findings, run.run_id)) return null;
  return { runId: run.run_id, step, dest, phase: audit.audit_phase, trIds: run.tr_ids || [] };
}

/** describePmWait(wait) -> what the wait is and what to do next; names no launch and no session id. */
function describePmWait(wait) {
  const id = safeRunId(wait.runId);
  return (
    `The plan audit run ${id} (${wait.step}) still waits for the verdict of its assigned PM. ` +
    "Do not launch a supervisor-audit subagent for it. " +
    "Run next-step --gate in this session and follow its GATE_ACTION. " +
    `${describeAcceptanceCommand(id)} ${RERUN_AFTER_WAIT}`
  );
}

module.exports = { pmWaitRun, describePmWait, planStepOfCause, RERUN_AFTER_WAIT, RERUN_NOW };
