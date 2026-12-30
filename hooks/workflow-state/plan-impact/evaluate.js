"use strict";
// hooks/workflow-state/plan-impact/evaluate.js — what a plan change asks of the session now (#2929).
// next-step and the commit gate both read this one answer.

const { PLAN_STEPS, planImpactKey, lastVerdict } = require("./record");

// waitingPlans(...) -> the confirmed plans whose current content is not a settled version yet.
function waitingPlans(sid, state, group, opts) {
  const E = require("../effective-state");
  const { statusOf, differsFromConfirmed, wasConfirmed } = require("./version-check");
  const { VALID_STEPS } = require("../state-io/core");
  const end = group.reset_to ? VALID_STEPS.indexOf(group.reset_to) : VALID_STEPS.length;
  return PLAN_STEPS.filter((step) => {
    const raw = statusOf(state, step);
    if (raw === "skipped" || !wasConfirmed(state, step) || VALID_STEPS.indexOf(step) >= end) return false;
    if (differsFromConfirmed(sid, step, state)) return true;
    const refusal = E.gatedCompleteRefusal(step, raw, state, sid, opts);
    return refusal === "unapproved-complete" || (!!refusal && group.state !== "idle");
  });
}

// evaluatePlanImpact(sessionId, state, { repoDir }) -> { answer, key?, group?, plans?, reset_to?, error? }.
// answer: clear | wait-plan | reset | judge | error. Never throws.
function evaluatePlanImpact(sessionId, state, opts) {
  let key = null;
  const events = (state && state.events) || [];
  try {
    if (state.deliverable_type === "wf-meta" || require("../effective-state/post-delivery").isPostDeliverySession(state)) return { answer: "clear" };
    key = planImpactKey(events);
    const group = require("./fold").foldPlanImpact(events);
    const plans = waitingPlans(sessionId, state, group, opts);
    if (plans.length > 0) return { answer: "wait-plan", key, group, plans };
    if (group.reset_to) return { answer: "reset", key, group, reset_to: group.reset_to };
    return { answer: group.state === "due" ? "judge" : "clear", key, group };
  } catch (e) {
    const last = lastVerdict(events);
    if (key && last && last.by === "user" && last.result === "none" && last.key === key) return { answer: "clear", key };
    return { answer: "error", key, error: e.message };
  }
}

module.exports = { evaluatePlanImpact };
