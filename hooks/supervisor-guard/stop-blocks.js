"use strict";
// hooks/supervisor-guard/stop-blocks.js — the tail of supervisor-guard.js after audit Phase B, in its
// fixed order: (2) cumSev=error block, (3) hang / alertArmedAt block, the stashed audit WARN surface,
// (4) legacy layer2 advisory, the audit Phase A arm block, then (5) a plain exit. Each branch writes
// its payload and exits the process (block = exit 2), exactly as it did inline.

function write(payload) {
  try {
    process.stdout.write(JSON.stringify(payload) + "\n");
  } catch (_) {}
}

// runStopBlocks(c) — c carries the guard's already-read state and helpers:
// {userDialogTurn, cumSev, findings, alertPhase, hangDetected, alertArmedAt, isLegacyLayer2State,
//  pendingAuditWarnContext, terminalPhases, reasonArgs, formatCumSevErrorReason, formatL2ArmedReason,
//  tryIncrementFrozen, withAuditLaunch, evaluatePhaseA, phaseA()} where reasonArgs(cause?) supplies the
// formatter arguments after the first and phaseA() returns the evaluatePhaseA call's arguments.
function runStopBlocks(c) {
  const live = !c.terminalPhases.has(c.alertPhase);

  // (2)
  if (!c.userDialogTurn && c.cumSev === "error" && live) {
    if (c.tryIncrementFrozen()) process.exit(0);
    const reason = c.withAuditLaunch(c.formatCumSevErrorReason(c.findings, ...c.reasonArgs()));
    write({ decision: "block", reason, systemMessage: `[EM Supervisor] block severity=error findings=${c.findings.length}` });
    process.exit(2);
  }

  // (3)
  if (!c.userDialogTurn && (c.hangDetected || c.alertArmedAt) && live) {
    if (c.tryIncrementFrozen()) process.exit(0);
    const cause = c.hangDetected ? "sentinel-hang" : "scheduled-review";
    const reason = c.withAuditLaunch(c.formatL2ArmedReason(cause, ...c.reasonArgs()));
    write({ decision: "block", reason });
    process.exit(2);
  }

  // Audit WARN surface (sub-step 2d): after alert blocking branches, before advisory branch (4).
  // Precedence: audit BLOCK > C3 > alert BLOCK > audit WARN > alert advisory. Stash was set in Phase B.
  if (c.pendingAuditWarnContext !== null) {
    write({ additionalContext: c.pendingAuditWarnContext });
    process.exit(0);
  }

  // (4) advisory for cumSev=warning or cumSev=notice — legacy layer2 backward-compat only.
  // New alert-format state (state.alert) skips this branch; only old layer2 state files trigger it.
  if (!c.userDialogTurn && (c.cumSev === "warning" || c.cumSev === "notice") && live && c.isLegacyLayer2State) {
    write({ additionalContext: c.formatCumSevErrorReason(c.findings, ...c.reasonArgs()) });
    process.exit(0);
  }

  // (audit) Phase A: shift-left arm (#2256 S3/S4/S6), delegated whole to
  // supervisor-guard/audit-arm.js evaluatePhaseA (standalone mode, #2698 suppression window).
  if (c.evaluatePhaseA) {
    let reason = null;
    try {
      const result = c.evaluatePhaseA(...c.phaseA());
      reason = result && result.reason ? result.reason : null;
    } catch (_) { reason = null; }
    if (reason) {
      write({ decision: "block", reason });
      process.exit(2);
    }
  }

  // (5)
  process.exit(0);
}

module.exports = { runStopBlocks };
