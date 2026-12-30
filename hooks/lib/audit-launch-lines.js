"use strict";
// audit-launch-lines.js — the prompt lines agents/supervisor-audit.md needs to review the run in flight (#3382).

const { inFlightRun } = require("./audit-ledger");
const { controlPath } = require("../workflow-state/state-io/control-dir");

// auditLaunchLines(sid, state) -> the lines, or [] when no identified run is in flight.
function auditLaunchLines(sid, state) {
  const run = inFlightRun(state && state.audit);
  if (run === null) return [];
  const lines = [
    `State file: ${controlPath(sid, "supervisor-state.json")}`,
    `Trigger: ${run.cause || "unknown"}`,
    `Audit run ID: ${run.run_id}`,
    `Sub-checks: ${run.sub_checks.join(",") || "(none)"}`,
  ];
  if (Array.isArray(run.scope_drift) && run.scope_drift.length > 0) {
    lines.push(`Scope drift (undeclared files): ${run.scope_drift.join(", ")}`);
  }
  return lines;
}

module.exports = { auditLaunchLines };
