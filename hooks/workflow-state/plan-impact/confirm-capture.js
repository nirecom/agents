"use strict";
// hooks/workflow-state/plan-impact/confirm-capture.js — records a plan's confirmed version in the
// write that completes or re-approves it (#2929). appendEvents calls it under the state lock.

const { PLAN_STEPS, lastConfirmed } = require("./record");

class PlanSnapshotError extends Error {
  constructor(step, cause) {
    super(`the confirmed version of ${step} could not be saved (${(cause && cause.code) || "unreadable"}); fix the ${step} plan file or the session control directory, then complete the step again`);
    this.name = "PlanSnapshotError";
    this.code = "plan-snapshot-failed";
    this.step = step;
    this.cause = cause;
  }
}

const confirms = (e) => e.kind === "plan_approval" || (e.kind === "step_status" && e.status === "complete");

// withConfirmations(sid, next, appended) -> `next`, plus one plan_confirmed per plan whose version is
// new. A reset batch re-asserts earlier steps, which confirms nothing. Throws PlanSnapshotError.
function withConfirmations(sid, next, appended) {
  if (appended.some((e) => e.kind === "reset")) return next;
  const steps = PLAN_STEPS.filter((s) => appended.some((e) => e.step === s && confirms(e)));
  if (steps.length === 0) return next;
  const { statusOf, readPlan } = require("./version-check");
  const view = Object.assign({}, next, { steps: require("../state-io/projection").projectState(next).steps });
  const added = [];
  for (const step of steps) {
    if (statusOf(view, step) !== "complete") continue;
    try {
      const plan = readPlan(sid, step, view);
      const last = lastConfirmed(next.events)[step];
      if (!plan || (last && last.artifact_sha256 === plan.sha)) continue;
      require("./snapshot-store").saveSnapshot(plan.ownerSid, step, plan.sha, plan.text);
      added.push({ kind: "plan_confirmed", step, artifact_sha256: plan.sha, provenance: "observed", origin: "plan-confirm-capture" });
    } catch (e) {
      throw new PlanSnapshotError(step, e);
    }
  }
  if (added.length === 0) return next;
  const at = appended[appended.length - 1].at;
  const events = next.events.concat(added.map((e, i) => Object.assign(e, { at, seq: next.events.length + i + 1 })));
  return Object.assign({}, next, { events });
}

module.exports = { PlanSnapshotError, withConfirmations };
