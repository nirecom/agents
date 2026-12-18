"use strict";
// hooks/show-plan-link/entry.js — the plan-link row of one written plan (show-plan-link.js after-write):
// its link (from the sync result, else the published copy), its step's gate, and its readiness.

const { getSuffix } = require("../lib/plan-confirm-flag");

// gateOf(step, timeoutMs) -> the step's own gate (#2729); never aggregated across steps, so a
// mixed write gets one duty per step. A spent budget or a throw is ERROR, which renders as ON.
function gateOf(step, timeoutMs) {
  try {
    const { NEXT_STEP_GATE_PROBE_TIMEOUT_MS } = require("../../bin/workflow/lib/next-step/gate-line");
    const { planGateState } = require("../lib/confirm-gate/plan-gate");
    return planGateState(step, { timeoutMs: Math.min(NEXT_STEP_GATE_PROBE_TIMEOUT_MS, timeoutMs) });
  } catch (_) {
    return "ERROR";
  }
}

// readinessOf(sid, step, gate) -> the stage's stageReadiness state (#2961), judged on the gate already
// probed; no session or a throw is unknown, which keeps the gate's duty.
function readinessOf(sid, step, gate) {
  if (!sid || !step) return "unknown";
  try { return require("../lib/presentation-readiness").stageReadiness(sid, step, { gate }).state; } catch (_) { return "unknown"; }
}

// entryFor(run, gateTimeoutMs, sid) -> {stage, gate, readiness, url?, path?, reason?} — the plan-link
// row of one written plan. The row is keyed by the artifact name, the gate by its step.
function entryFor(run, gateTimeoutMs, sid) {
  let step = null;
  try { step = require("../workflow-state/plan-step-table").stepForSuffix(getSuffix(run.filePath)); } catch (_) { /* ERROR below */ }
  const gate = gateOf(step, gateTimeoutMs);
  return { ...linkEntryFor(run), gate, readiness: readinessOf(sid, step, gate) };
}

function linkEntryFor(run) {
  const PL = require("../lib/plan-link");
  const stage = getSuffix(run.filePath);
  const r = run.result || {};
  // Not a regular file: the path may name what a link points at, so only the stage is shown.
  if (r.status === "skipped" && r.reason === "not-regular-file") return { stage, reason: PL.REASONS.NOT_PUBLISHED };
  const fromSync = PL.linkFromSyncResult(r);
  if (fromSync.url) return { stage, url: fromSync.url, path: run.absPath };
  if (fromSync.reason !== PL.REASONS.NOT_PUBLISHED) return { stage, path: run.absPath, reason: fromSync.reason };
  // Not pushed now: the plan may still be at the destination unchanged from an earlier write.
  let link = {};
  try { link = PL.linkForFile(run.absPath); } catch (_) { link = {}; }
  if (link.url) return { stage, url: link.url, path: run.absPath };
  return { stage, path: run.absPath, reason: fromSync.reason };
}

module.exports = { gateOf, readinessOf, entryFor, linkEntryFor };
