"use strict";
// decideReset (#2852, #3143, #3038): allow, ask or limit for one RESET_FROM_<target>. Reads only; any doubt asks.
// The reentry limit is judged before the structural checks (current step, target, CONFIRM_* flag), so a
// structural ask on a reset that also hits the limit becomes a "limit" decision carrying the structural
// why: the gate records its reentry_ask and one approval reaches the reset. Only an unreadable state and
// an unknown step ask without judging the limit. bSeq names the B record (#3170) that skipped the
// CONFIRM_* ask; the caller must record it or ask after all.

const { VALID_STEPS } = require("../workflow-state/state-io");
const { assertStreamIntegrity } = require("../workflow-state/state-io/projection");
const { phaseOf, canonicalStepName } = require("../workflow-state/step-table");
const { resolveReconciledCurrentStep } = require("../workflow-state/reconciled-current-step");
const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");
const { isConfirmFlagOffFromFile } = require("../lib/plan-confirm-flag");
const { limitSteps } = require("../workflow-state/reentry");
const { resetRows } = require("../workflow-state/reentry/reason-block");
const { findValidBRecord } = require("../workflow-state/upstream-b/valid");

const DECIDE_FAILED = "error: decide-failed";

// confirmFlagHit(target) — a CONFIRM_* flag of the target's plan row or a later one is not off.
function confirmFlagHit(target) {
  const at = VALID_STEPS.indexOf(target);
  return Object.keys(PLAN_STEP_TABLE).some((step) => VALID_STEPS.indexOf(step) >= at && !isConfirmFlagOffFromFile(PLAN_STEP_TABLE[step].confirmFlag));
}

const logError = (e) => {
  try { process.stderr.write(`decideReset: ${(e && e.stack) || e}\n`); } catch { /* the ask stands */ }
};

// unjudged(code, target) — the why of an ask taken before the reentry limit could be judged.
const unjudged = (code, target) =>
  `${code}; reentry limit not judged — fix the state file, then re-run RESET_FROM_${target}`;

// structuralWhy(state, sid, step, repoDir, checkpoint) -> { why, bSeq }: the structural ask (why) or none.
function structuralWhy(state, sid, step, repoDir, checkpoint) {
  const profile = require("../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir });
  checkpoint("current-step");
  const cur = resolveReconciledCurrentStep(state, sid, { repoDir, profile });
  if (!cur.ok) return { why: "current-step-unreadable" };
  if (cur.step === null) return { why: "no-current-step" };
  if (VALID_STEPS.indexOf(step) >= VALID_STEPS.indexOf(cur.step)) return { why: `target-at-or-after-current-step (${cur.step})` };
  if (phaseOf(step) === "pre-implementation" && confirmFlagHit(step)) {
    // #3170 S5-1: a valid B record of the user's own answer stands in for the structural ask.
    const rec = findValidBRecord(sid, state.events, step);
    if (!rec) return { why: "confirm-flag-not-off" };
    return { why: null, bSeq: rec.seq };
  }
  return { why: null };
}

function decideReset(args) {
  const { state, sid, target, repoDir } = args || {};
  const checkpoint = typeof (args && args.checkpoint) === "function" ? args.checkpoint : () => {};
  let rows = [];
  const ask = (why) => ({ decision: "ask", why, rows });
  // (c) the state: the limit cannot be judged without it.
  if (!state || typeof state !== "object" || !Array.isArray(state.events)) return ask(unjudged("state-unreadable", target));
  if (!state.steps || typeof state.steps !== "object") return ask(unjudged("state-unreadable", target));
  try {
    assertStreamIntegrity(state.events);
    rows = resetRows(state.events);
  } catch (e) {
    logError(e);
    return ask(unjudged("state-unreadable (event stream)", target));
  }
  // (b) the target name.
  const step = canonicalStepName(target);
  if (phaseOf(step) === null) {
    return ask(`unknown-step (${target}); valid steps: ${VALID_STEPS.join(", ")} — re-run with the correct name: RESET_FROM_<step>`);
  }
  // The reentry limit, before any structural check.
  let limit;
  try {
    checkpoint("reentry");
    limit = limitSteps(state, state.events, step, sid);
  } catch (e) {
    logError(e);
    return ask(`${DECIDE_FAILED} (reentry limit not judged)`);
  }
  const hit = limit.length > 0;
  const limited = (structural, bSeq) => ({
    decision: "limit", why: `${structural ? `${structural}; ` : ""}reentry-limit: ${limit.join(", ")}`,
    structural: structural || null, limit, target: step, rows, bSeq,
    // #3267 S10: what the ask shows per limit step (residual, open HIGH, changes, reentry note).
    facts: { sid, repoDir, view: state },
  });
  // (a) the structural checks.
  let s;
  try {
    s = structuralWhy(state, sid, step, repoDir, checkpoint);
  } catch (e) {
    logError(e);
    return hit ? limited(DECIDE_FAILED) : ask(DECIDE_FAILED);
  }
  if (s.why) return hit ? limited(s.why) : ask(s.why);
  if (hit) return limited(null, s.bSeq);
  return { decision: "allow", why: "below-reentry-limit", rows, target: step, bSeq: s.bSeq };
}

module.exports = { decideReset };
