"use strict";
// exemptions.js — when the C4 premature-stop guard stays quiet. Add a row to extend the conditions, together with
// its row in hooks/lib/stop-exemption-policy.js.
// phase="session"          : decidable from session state alone, before next-step runs
// phase="next-step-output" : decidable only after seeing next-step's output (REASON)
// Each test is a pure function of (ctx, deps) — it must not close over the hook's run-time
// bindings, or it throws ReferenceError (see #1794).

// A pause is SCOPED to a step since #1624, so the marker can only be judged
// against the step the session is actually on. Resolved here rather than
// through `deps` so the row adds no new dependency to the table's contract.
function currentStepOf(sid) {
  try {
    return require("../workflow-state/current-step").resolveCurrentEffectiveStep(sid);
  } catch (_e) {
    return null;
  }
}

const C4_EXEMPTIONS = [
  { id: "workflow-off",      phase: "session", test: (c, d) => d.isWorkflowOff(c.sid) },
  { id: "next-step-paused",  phase: "session",
    test: (c, d) => d.isNextStepPaused(c.sid, currentStepOf(c.sid)) },
  // #3334: the handover's own Stop hook speaks for this turn; both lanes yield to it.
  { id: "session-handover", phase: "session",
    test: (c, d) => typeof d.isHandingOver === "function" && d.isHandingOver(c.sid) === true },
  // The next two rows yield to a Stop guard that is about to ask. They come before pre-workflow-init and
  // step-in-flight, whose lanes can still block (mechanism failure, Jev consult) in the same Stop.
  // #2935 S8: the confirm guard's continue outranks C4 and Jev while an approval is awaited.
  { id: "pending-presentation", phase: "session",
    test: (c, d) => typeof d.yieldsToPresentation === "function" && d.yieldsToPresentation(c.sid, c.cwd) === true },
  // #3382: the display guard asks for the body, or for the procedure to resume; both lanes yield to it.
  { id: "pending-verbatim-display", phase: "session",
    test: (c, d) => typeof d.yieldsToVerbatimDisplay === "function" && d.yieldsToVerbatimDisplay(c.sid, c.input) === true },
  { id: "pre-workflow-init", phase: "session", test: (c, d) => !d.isWorkflowStarted(c.sid) },
  { id: "step-in-flight",    phase: "session", test: (c, d) => !!d.anyStepInFlight(c.sid) },
  // #2920: an aborted session has no pending work to nudge toward; quiets both lanes.
  { id: "workflow-aborted",  phase: "session", test: (c, d) => d.isWorkflowAborted(c.sid) === true },
  // #2941: a PM session (archived included) has no workflow to nudge toward.
  { id: "pm-session", phase: "session", test: (c, d) => typeof d.isPmSession === "function" && d.isPmSession(c.sid) },
  // #2277/#2650: a plan presentation turn with no CONFIRM echo from its continuation, or after a Deny, waits for approval.
  { id: "awaiting-plan-approval", phase: "next-step-output",
    test: (c, _d) => typeof c.reason === "string" && c.reason.startsWith("awaiting-plan-approval:") },
  // #2527 4-4: the human merges the PR on the web; the background poller resumes the session.
  { id: "human-web-merge-wait", phase: "next-step-output",
    test: (c, _d) => c.wait === "human-web-merge" },
  // #2698: next-step-output (not session) so the mechanism-failure lane above stays unchanged.
  { id: "user-dialog-turn", phase: "next-step-output",
    test: (c, d) => d.isUserDialogTurn(c.input) },
  // #2461: next-step advised holding the next skill back this turn; the stop is that advice obeyed.
  { id: "jev-wait-on-invoke", phase: "next-step-output", test: (c, _d) => c.jevAdvice === "wait-on-invoke" },
  // #2920: late backstop for the session row — next-step's REASON=workflow-aborted*.
  { id: "workflow-aborted-reason", phase: "next-step-output",
    test: (c, _d) => typeof c.reason === "string" && c.reason.startsWith("workflow-aborted") },
];

// Per-finding exemptions for the mechanism-failure lane only; mirrors hooks/user-prompt-submit-mechanism-check.js
// on the same EXEMPTION_MATRIX row (pre-workflow-init's c4 column) (#2213). Deliberate duplication: the
// #2169 side stays the reference; tests/feature-2169-.../p-wiring.sh cross-checks that the two agree.
const C4_MECHANISM_EXEMPTIONS = [
  { id: "pre-workflow-init",
    test: (sid, finding, d) =>
      !d.isWorkflowStarted(sid) && d.isLookaheadOnlyInFlight(sid, finding.step) },
];

function isFindingExemptFromC4(sid, finding, deps) {
  const matrix = require("../lib/stop-exemption-policy").EXEMPTION_MATRIX || {};
  for (const row of C4_MECHANISM_EXEMPTIONS) {
    const matrixRow = matrix[row.id];
    if (!matrixRow || !matrixRow.c4) continue;
    try {
      if (row.test(sid, finding, deps)) return true;
    } catch (_e) {
      // fail-closed: do not exempt
    }
  }
  return false;
}

// Assembles the predicates the table needs. Both the hook body and tests use
// only this function, so the wiring never diverges between the two.
// A require failure throws here and is caught by the caller — same handling
// as any other dependency load failure.
function buildExemptionDeps() {
  const { isWorkflowOff, isNextStepPaused } =
    require("../lib/session-markers");
  const { isWorkflowStarted, anyStepInFlight, isLookaheadOnlyInFlight, isWorkflowAborted } =
    require("../workflow-state");
  const { isUserDialogTurn } = require("../lib/user-dialog-turn");
  const isPmSession = (sid) => require("../pm-session/schema").hasPmMark(require("../workflow-state/state-io").readRawState(sid));
  const { yieldsToPresentation, yieldsToVerbatimDisplay } = require("../lib/stop-block-priority");
  const { isHandingOver } = require("../lib/session-handover/signal");
  return {
    isWorkflowOff, isNextStepPaused, isWorkflowStarted,
    anyStepInFlight, isLookaheadOnlyInFlight, isUserDialogTurn, isWorkflowAborted, isPmSession,
    yieldsToPresentation, yieldsToVerbatimDisplay, isHandingOver,
  };
}

// An exemption holds only when it can be actively proven. A predicate that
// throws is treated as NOT holding, and its id is pushed onto `degraded` so
// evaluation continues to the next row. Treating a throw as exempt would let
// a single buggy predicate silence C4 across every session.
function firstExemption(phase, ctx, deps, degraded) {
  for (const e of C4_EXEMPTIONS) {
    if (e.phase !== phase) continue;
    let hit = false;
    try {
      hit = e.test(ctx, deps);
    } catch (_err) {
      if (degraded) degraded.push(e.id);
      continue;
    }
    if (hit) return e.id;
  }
  return null;
}

module.exports = { C4_EXEMPTIONS, C4_MECHANISM_EXEMPTIONS, buildExemptionDeps, firstExemption, isFindingExemptFromC4 };
