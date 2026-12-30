"use strict";
// next-step's side of the plan-impact judgment (#2929): the verdict that comes before the ordinary
// walk, and the note lines that carry the fixes to each step after a return.

const { VALID_STEPS } = require("../../../../hooks/workflow-state/state-io/core");
const { effectiveStatus } = require("../../../../hooks/workflow-state/effective-state");
const { firstUnsettledStep } = require("../../../../hooks/workflow-state/reconciled-current-step");
const { evaluatePlanImpact } = require("../../../../hooks/workflow-state/plan-impact/evaluate");
const { PLAN_STEPS, lastVerdict, userNoneSentinel } = require("../../../../hooks/workflow-state/plan-impact/record");
const { statusOf, readPlan } = require("../../../../hooks/workflow-state/plan-impact/version-check");
const { writeControlFile } = require("../../../../hooks/workflow-state/plan-impact/snapshot-store");

const idx = (step) => VALID_STEPS.indexOf(step);

const VERDICTS = {
  // The walk itself names the changed plan, or a step before it.
  "wait-plan": (e, currentStep) => (currentStep && idx(currentStep) <= idx(e.plans[0]) ? null : {
    action: "blocked", reason: `plan-impact-wait-plan: ${e.plans[0]}`,
    hint: `The current ${e.plans[0]} plan is not its confirmed version. Complete the ${e.plans[0]} step again through its skill, then re-run next-step.`,
  }),
  reset: (e) => ({
    action: "invoke", reason: `plan-impact-reset: ${e.reset_to}`,
    hint: `A plan change needs work from ${e.reset_to} on. Emit echo "<<WORKFLOW_RESET_FROM_${e.reset_to}: {what the plan change needs}>>", then re-run next-step.`,
  }),
  judge: () => ({
    action: "invoke", reason: "plan-impact-judge",
    hint: "A completed plan changed. Follow skills/_shared/plan-impact-judgment.md to judge whether downstream plans, tests or code need a fix.",
  }),
  error: (e) => ({
    action: "blocked", reason: "plan-impact-error",
    hint: `The plan-impact state cannot be read (${e.error}). Remove the cause and re-run next-step. ` + (e.key
      ? `If it stays broken, the user can settle the plan change: ${userNoneSentinel(e.key)}`
      : "If a plan version cannot be read, complete that plan step again first."),
  }),
};

// planImpactVerdict(sid, state, repoDir, currentStep) -> { action, reason, hint } | null. NEXT_HINT is
// printed inside single quotes, so an error text loses its own.
function planImpactVerdict(sid, state, repoDir, currentStep) {
  const e = evaluatePlanImpact(sid, state, { repoDir });
  const v = VERDICTS[e.answer] ? VERDICTS[e.answer](e, currentStep) : null;
  return v && { ...v, hint: v.hint.replace(/'/g, "").replace(/[\r\n]+/g, " ") };
}

function changesLine(sid, state, group) {
  try {
    const { planDiffs } = require("../plan-impact/plan-diff");
    return "PLAN_IMPACT_DIFF=" + writeControlFile(sid, "plan-impact-changes.md", planDiffs(sid, state, group));
  } catch (_) {
    const plans = PLAN_STEPS.filter((s) => group.latest[s] && group.latest[s] !== group.base[s]).map((s) => readPlan(sid, s, state));
    return "PLAN_IMPACT_PLANS=" + plans.filter(Boolean).map((p) => p.path).join(", ");
  }
}

// planImpactNoteLines(profile, sid, repoDir, state) -> while a returned change is being fixed: the
// current step's fixes (a user reason at every step from its target on) and the plan diff file.
function planImpactNoteLines(profile, sid, repoDir, state) {
  try {
    const { group, plans = [] } = evaluatePlanImpact(sid, state, { repoDir });
    if (!group || group.state !== "returned") return [];
    const step = firstUnsettledStep((s) => (plans.includes(s) ? "pending" : effectiveStatus(s, statusOf(state, s), profile)));
    const v = lastVerdict(state.events);
    const fixes = v.by === "user" ? (idx(step) >= idx(v.return_step) ? v.fixes : []) : v.fixes.filter((f) => f.step === step);
    return [...fixes.map((f) => `PLAN_IMPACT_FIX=${f.step} | ${f.path} | ${f.what}`), changesLine(sid, state, group)];
  } catch (_) {
    return [];
  }
}

module.exports = { planImpactVerdict, planImpactNoteLines };
