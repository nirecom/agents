"use strict";
// Handles RESET_FROM_{step} sentinels, which roll back workflow state to a
// specified step (marking that step and all subsequent steps as pending).
//
// Since #1733 the rollback is an APPEND, not a rewrite: the reset is recorded as
// a `reset` anchor followed by the declared statuses it implies. Nothing before
// the anchor is touched, so the pre-reset history stays readable — and the
// top-level session settings (closes_issues, deliverable_type, session_model,
// last_pushed_sha) can no longer be dropped, because they are never rebuilt.

const { validateSkipReason } = require("./skip-reason");
const { RESET_FROM_RE_DQ, RESET_FROM_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
const { VALID_STEPS, readState, appendEvents, clearDeliveryProfile } = require("../workflow-state");
const { UnapprovedCompletionError } = require("../workflow-state/completion-approval");
const { recordRiskSignal } = require("../lib/risk-signal");
const { NETWORK_EVIDENCE_STEPS } = require("../workflow-state/effective-state");
const { upstreamBStamp } = require("./reset-handler/upstream-b");
const { PriorStepNotSkippableError, assertPriorGatesApproved, priorStepEvents } = require("./reset-handler/prior-steps");

const ORIGIN = "reset-sentinel";

// The full event batch a reset from `fromStep` implies, in audit order. The prior steps are
// re-asserted complete except a kept skip (#3038, prior-steps.js), judged on the pre-batch view and
// events; a skip outside the skippable set throws PriorStepNotSkippableError.
function buildResetEvents(fromStep, rawReason, view, events, sid) {
  const fromIndex = VALID_STEPS.indexOf(fromStep);
  const batch = [
    { kind: "reset", from_step: fromStep, reason: rawReason, provenance: "declared", origin: ORIGIN },
    ...priorStepEvents(sid, fromStep, view, events, ORIGIN),
  ];

  // Everything from the target onward returns to a clean pending: the annotations
  // are cleared EXPLICITLY (a tombstone event) rather than by rebuilding the step
  // object, so the values they carried stay in the stream.
  for (let i = fromIndex; i < VALID_STEPS.length; i++) {
    batch.push({ kind: "step_annotations_cleared", step: VALID_STEPS[i], provenance: "declared", origin: ORIGIN });
    batch.push({ kind: "step_status", step: VALID_STEPS[i], status: "pending", provenance: "declared", origin: ORIGIN });
  }
  return batch;
}

// resetReentries(sid, fromStep, projection, events, toolUseId) -> {reentries} for the steps from fromStep
// on that reenter (#3038 reentersOnReset: complete, or a review row in the current window; trigger
// reset:<seq of the reset event>), or {limit} when the reset takes a step to the reentry limit and no
// valid reset-gate ask of this call approved it (#3143).
function resetReentries(sid, fromStep, projection, events, toolUseId) {
  const R = require("../workflow-state/reentry");
  const limit = R.limitSteps(projection, events, fromStep, sid);
  const ask = limit.length ? R.findValidResetAsk(events, fromStep, limit, toolUseId) : null;
  if (limit.length && !ask) return { limit };
  const triggerId = `reset:${events.length + 1}`;
  const reentries = R.stepsReenteringFrom(sid, events, projection, VALID_STEPS.indexOf(fromStep))
    .map((s) => R.reentryEventFor(projection, events, s, Object.assign({ cause: "reset", triggerId, origin: ORIGIN },
      limit.includes(s) ? { approvedBy: R.RESET_GATE_APPROVER, askSeq: ask.seq } : {})))
    .filter(Boolean);
  return { reentries };
}

// #2795: a rollback to a plan step re-opens that stage and the later ones, so
// their pre-confirm audit run counts start over. The step of each counted TR
// comes from the trigger table (triggerById), never a hand-written map.
function resetStageAuditRunCounts(sessionId, fromStep, pushMessage) {
  try {
    const { triggerById } = require("../lib/audit-triggers");
    const { resetAuditRunCounts, AUDIT_DEFAULTS } = require("../lib/supervisor-state-writer/audit-run");
    const fromIndex = VALID_STEPS.indexOf(fromStep);
    const trIds = Object.keys(AUDIT_DEFAULTS.audit_run_counts).filter((tr) => {
      const t = triggerById(tr);
      return t && t.step && VALID_STEPS.indexOf(t.step) >= fromIndex;
    });
    if (trIds.length === 0) return;
    if (!resetAuditRunCounts(sessionId, trIds)) throw new Error("state write refused");
  } catch (e) {
    pushMessage(`workflow-mark: warning — reset applied but the audit run counts were NOT reset: ${e.message}`);
  }
}

// The applied-reset notice. A network-evidence step (push_branch and later) reads complete again
// at read time while the PR head equals HEAD (effective-state stage 4), so say what re-opens it.
function appliedNotice(fromStep) {
  const base = `[workflow] reset-from ${fromStep}: ${fromStep} and later steps reset to pending.`;
  if (!NETWORK_EVIDENCE_STEPS.includes(fromStep)) return base;
  return `${base} While the PR head equals HEAD, network evidence still reads ${fromStep} as complete; ` +
    "a re-push needs a new commit.";
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;

  const resetMatch = cmd.match(RESET_FROM_RE_DQ);

  // --- LOOKSLIKE early intercept: catches bare/malformed RESET_FROM forms ---
  if (!resetMatch && RESET_FROM_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      `workflow-mark: malformed RESET_FROM — ` +
        `expected: echo "<<WORKFLOW_RESET_FROM_{step}: {reason}>>" ` +
        `(reason must be >=3 non-space chars, no '>')`
    );
    return true;
  }

  // --- RESET_FROM handler ---
  if (resetMatch) {
    const [, fromStep, rawReason] = resetMatch;

    const v = validateSkipReason(rawReason);
    if (!v.ok) {
      pushUnapplied(
        `workflow-mark: RESET_FROM rejected — ${v.msg} ` +
          `Re-run: echo "<<WORKFLOW_RESET_FROM_${fromStep}: {better reason}>>"`
      );
      return true;
    }

    if (!VALID_STEPS.includes(fromStep)) {
      pushUnapplied(
        `workflow-mark: ERROR — unknown step "${fromStep}" for RESET_FROM; ` +
        `state NOT changed. Valid steps: ${VALID_STEPS.join(", ")}. ` +
        `Re-run with the correct name: echo "<<WORKFLOW_RESET_FROM_{step}: {reason}>>"`
      );
      return true;
    }

    // #526: INFO on purpose, not pushUnapplied — the strong channel would hard-fail the recovery
    // the user is attempting; the text still says NOT applied, and the Stop backstop notices it too.
    if (!sessionId) {
      pushMessage(
        `workflow-mark: could not resolve session_id — reset-from "${fromStep}" NOT applied. ` +
          `Re-run: echo "<<WORKFLOW_RESET_FROM_${fromStep}: {reason}>>"`
      );
      return true;
    }

    try {
      // A reset is a rollback of an EXISTING session. With no readable state there
      // is nothing to roll back, and materialising a file here would fabricate a
      // session whose whole history is a reset — or overwrite a corrupt file that
      // is the only remaining evidence of what went wrong. Fail closed in both.
      if (!readState(sessionId)) {
        pushUnapplied(
          `workflow-mark: reset-from "${fromStep}" NOT applied — no readable workflow state ` +
            `for this session.`
        );
        return true;
      }
      // Builder form: the batch is produced INSIDE the lock, so two resets racing
      // on the same file both land instead of one clobbering the other, and the
      // prior-gate verdict is taken on the very state the batch is appended to.
      let limitRefused = null;
      let bRefused = false;
      try {
        appendEvents(sessionId, (_events, projection) => {
          // The evaluator resolves an ownerless inherited approval through upstream_session_id
          // and the event history, which the bare projection lacks.
          assertPriorGatesApproved(sessionId, fromStep,
            Object.assign({}, readState(sessionId), { events: _events }, projection), ctx.repoCwd);
          // Built first: a prior skip outside the skippable set refuses before anything else is judged.
          const batch = buildResetEvents(fromStep, rawReason, projection, _events, sessionId);
          const b = upstreamBStamp(sessionId, _events, fromStep, ctx.toolUseId);
          if (b.refused) {
            bRefused = true;
            return [];
          }
          const r = resetReentries(sessionId, fromStep, projection, _events, ctx.toolUseId);
          if (r.limit) {
            limitRefused = r.limit;
            return [];
          }
          if (b.seq !== undefined) batch[0].upstream_b_seq = b.seq;
          return batch.concat(r.reentries);
        });
      } catch (e) {
        if (e instanceof PriorStepNotSkippableError) {
          pushUnapplied(
            `workflow-mark: RESET_FROM_${fromStep} refused — prior-step-not-skippable: ${e.step} is skipped but outside ` +
              `this session's skippable steps, so the reset cannot keep or complete it. Re-open it: ` +
              `echo "<<WORKFLOW_RESET_FROM_${e.step}: {reason}>>"`
          );
          return true;
        }
        if (!(e instanceof UnapprovedCompletionError)) throw e;
        pushUnapplied(
          `workflow-mark: RESET_FROM_${fromStep} refused — ${e.step} has no verified approval ` +
            `(${e.code}). ${e.recovery}`
        );
        return true;
      }
      if (bRefused) {
        pushUnapplied(`workflow-mark: reset-from "${fromStep}" NOT applied — the B record the gate skipped the confirm ask on is no longer valid; re-run the reset to be asked.`);
        return true;
      }
      if (limitRefused) {
        pushUnapplied(`workflow-mark: reset-from "${fromStep}" NOT applied — reentry-limit: no ask recorded (${limitRefused.join(", ")})`);
        return true;
      }
      pushMessage(appliedNotice(fromStep));
      // #2527 judgment D: re-opening branching_complete re-opens the delivery decision,
      // so the pinned profile is cleared for the re-completion to record afresh. A
      // reset from a later step keeps it.
      if (VALID_STEPS.indexOf(fromStep) <= VALID_STEPS.indexOf("branching_complete")) {
        try {
          clearDeliveryProfile(sessionId);
        } catch (e) {
          pushMessage(`workflow-mark: warning — reset applied but the delivery profile was NOT cleared: ${e.message}`);
        }
      }
      // The reset event above is the one record of the rollback (#2652); the state handoff
      // reader derives its entry from it. Only the omission-check risk stamp remains here.
      try {
        recordRiskSignal(sessionId, "reset-from");
      } catch (_e) { /* a lost stamp must not read as a failed reset */ }
      resetStageAuditRunCounts(sessionId, fromStep, pushMessage);
    } catch (e) {
      pushUnapplied(`workflow-mark: reset-from failed — ${e.message}.`);
    }
    return true;
  }

  return false;
}

module.exports = { handle, buildResetEvents };
