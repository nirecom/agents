"use strict";
// next-step's quiet layer (#1607, #2920, #2941), checked in this order (by reason): `pm-session`, paused, workflow-off, aborted.
// resolveQuietExit(sid, state) -> { action, skill, hint, reason } | null. Fail-open: an error
// reading a marker or the state yields null so the ordinary walk runs.

const HOOKS = "../../../../hooks";

function pausedOrOff(sid) {
  const { isNextStepPaused, isWorkflowOff } = require(HOOKS + "/lib/session-markers");
  const { resolveCurrentEffectiveStep } = require(HOOKS + "/workflow-state/current-step");
  if (isNextStepPaused(sid, resolveCurrentEffectiveStep(sid))) {
    return {
      action: "paused", skill: "", reason: "next-step-paused",
      hint: "next-step is quiet. Take no workflow action; continue the out-of-workflow work. " +
        "Resume with: echo \"<<WORKFLOW_NEXT_STEP_RESUME: {reason}>>\"",
    };
  }
  if (isWorkflowOff(sid)) {
    return {
      action: "paused", skill: "", reason: "workflow-off-quiet",
      hint: "workflow enforcement is OFF, so next-step is quiet. Take no workflow action. " +
        "Restore with: echo \"<<WORKFLOW_ENFORCE_WORKFLOW_ON: {reason}>>\" " +
        "(a next-step resume sentinel does NOT clear workflow-OFF)",
    };
  }
  return null;
}

// Scenario A (abort-sentinel) owns its own cleanup until a downstream adopts it; scenario B
// (adopt-auto / abort-cli), or an A taken over by a downstream, hands the worktree to that
// downstream, so it is done at once.
function aborted(sid, state) {
  const { readState, isSettledStatus } = require(HOOKS + "/workflow-state");
  const { readWorkflowAbort } = require(HOOKS + "/workflow-state/workflow-abort");
  const view = state || readState(sid);
  const abort = readWorkflowAbort(view || sid);
  if (!abort) return null;
  if (abort.downstream_session_id) {
    return {
      action: "done", skill: "", reason: "workflow-aborted",
      hint: "This session was aborted (" + abort.origin + "); the worktree and branch belong to the session-downstream " +
        abort.downstream_session_id + " and are not cleaned up here. Take no workflow action here.",
    };
  }
  const cleanup = view && view.steps && view.steps.cleanup;
  if (cleanup && isSettledStatus(cleanup.status)) {
    return { action: "done", skill: "", reason: "workflow-aborted", hint: "This session was aborted and its cleanup is settled." };
  }
  return {
    action: "invoke", skill: "worktree-end", reason: "workflow-aborted-cleanup",
    hint: "This session was aborted. Run /worktree-end via the Skill tool to clean up the worktree and branch.",
  };
}

const ACTIVE = "This is a PM session: it has no workflow steps and no session-close. Take no workflow action; the issue list changes only when the user types /pm-add or /pm-remove.";
const ENDED = "This PM session has ended (archived). Take no workflow action; start new work in a new session.";

// retiredHint(sid, raw) -> the wording for a PM session that is no longer the current one (#3056 p3 R2-4), or null
// to keep the archived-or-active wording; roleOf failing keeps it too.
function retiredHint(sid, raw) {
  if (raw.pm.archived_at) return null;
  let r;
  try { r = require(HOOKS + "/pm-session/role").roleOf(sid); } catch (_e) { return null; }
  if (!r || typeof r !== "object" || r.role !== "retired") return null;
  const next = raw.pm.successor_session_id;
  return next
    ? `This PM session was handed over to session ${next}; it is no longer a PM session. Take no workflow action; start new work in a new session.`
    : "This session is no longer the current PM session (a later session holds this PM). Take no workflow action; start new work in a new session.";
}

// #2941: a PM session has no workflow; the paused is non-resumable (no RESUME sentinel applies).
function pmSession(sid) {
  const pm = require(HOOKS + "/pm-session/schema");
  const raw = require(HOOKS + "/workflow-state/state-io").readRawState(sid);
  if (!pm.hasPmMark(raw)) return null;
  const hint = retiredHint(sid, raw) || (pm.isActivePm(raw) ? ACTIVE : ENDED);
  return { action: "paused", skill: "", reason: "pm-session", hint };
}

function resolveQuietExit(sid, state) {
  try {
    const pm = pmSession(sid);
    if (pm) return pm;
  } catch (_e) { /* fail-open */ }
  try {
    const quiet = pausedOrOff(sid);
    if (quiet) return quiet;
  } catch (_e) { /* fail-open */ }
  try {
    return aborted(sid, state);
  } catch (_e) {
    return null;
  }
}

module.exports = { resolveQuietExit };
