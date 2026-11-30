"use strict";
// decideReset (#2852, #3143): allow, ask or limit for one RESET_FROM_<target>. Reads only; any doubt asks.
// Structural asks (state, current step, target, CONFIRM_* flag) come first; then the reset asks with
// decision "limit" when it takes a complete step to the reentry limit. bSeq names the B record (#3170)
// that skipped the CONFIRM_* ask; the caller must record it or ask after all.

const { VALID_STEPS } = require("../workflow-state/state-io");
const { assertStreamIntegrity } = require("../workflow-state/state-io/projection");
const { phaseOf, canonicalStepName } = require("../workflow-state/step-table");
const { resolveReconciledCurrentStep } = require("../workflow-state/reconciled-current-step");
const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");
const { isConfirmFlagOffFromFile } = require("../lib/plan-confirm-flag");
const { limitSteps } = require("../workflow-state/reentry");
const { resetRows } = require("../workflow-state/reentry/reason-block");
const { findValidBRecord } = require("../workflow-state/upstream-b/valid");

// confirmFlagHit(target) — a CONFIRM_* flag of the target's plan row or a later one is not off.
function confirmFlagHit(target) {
  const at = VALID_STEPS.indexOf(target);
  return Object.keys(PLAN_STEP_TABLE).some((step) => VALID_STEPS.indexOf(step) >= at && !isConfirmFlagOffFromFile(PLAN_STEP_TABLE[step].confirmFlag));
}

function decideReset(args) {
  const { state, sid, target, repoDir } = args || {};
  const checkpoint = typeof (args && args.checkpoint) === "function" ? args.checkpoint : () => {};
  let rows = [];
  const ask = (why) => ({ decision: "ask", why, rows });
  try {
    if (!state || typeof state !== "object" || !Array.isArray(state.events)) return ask("state-unreadable");
    assertStreamIntegrity(state.events);
    if (!state.steps || typeof state.steps !== "object") return ask("state-unreadable");
    rows = resetRows(state.events);
    const profile = require("../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir });
    checkpoint("current-step");
    const cur = resolveReconciledCurrentStep(state, sid, { repoDir, profile });
    if (!cur.ok) return ask("current-step-unreadable");
    if (cur.step === null) return ask("no-current-step");
    const step = canonicalStepName(target);
    if (phaseOf(step) === null) return ask("unknown-step");
    if (VALID_STEPS.indexOf(step) >= VALID_STEPS.indexOf(cur.step)) return ask(`target-at-or-after-current-step (${cur.step})`);
    let bSeq;
    if (phaseOf(step) === "pre-implementation" && confirmFlagHit(step)) {
      // #3170 S5-1: a valid B record of the user's own answer stands in for the structural ask.
      const rec = findValidBRecord(sid, state.events, step);
      if (!rec) return ask("confirm-flag-not-off");
      bSeq = rec.seq;
    }
    checkpoint("reentry");
    const limit = limitSteps(state, state.events, step);
    if (limit.length > 0) return { decision: "limit", why: `reentry-limit: ${limit.join(", ")}`, limit, target: step, rows, bSeq };
    return { decision: "allow", why: "below-reentry-limit", rows, target: step, bSeq };
  } catch (e) {
    try { process.stderr.write(`decideReset: ${(e && e.stack) || e}\n`); } catch { /* the ask stands */ }
    return ask("error: decide-failed");
  }
}

module.exports = { decideReset };
