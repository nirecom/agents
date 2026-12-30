"use strict";
// The commit gate's side of the plan-impact judgment (#2929): no commit, docs-only and WIP included,
// passes while a changed plan is unconfirmed, unjudged or not reset yet.

const { evaluatePlanImpact } = require("../workflow-state/plan-impact/evaluate");
const { userNoneSentinel } = require("../workflow-state/plan-impact/record");

const NEEDED = {
  "wait-plan": (e) => `The current ${e.plans.join(", ")} plan is not its confirmed version.\n` +
    "Complete that plan step again through its skill, then run next-step.",
  judge: () => "A completed plan changed and nobody judged whether downstream plans, tests or code need a fix.\n" +
    "Run next-step and follow skills/_shared/plan-impact-judgment.md.",
  reset: (e) => `A plan change needs work from ${e.reset_to} on, and the reset is not done. Run:\n` +
    `  echo "<<WORKFLOW_RESET_FROM_${e.reset_to}: {what the plan change needs}>>"`,
  error: (e) => `The state of the plan change cannot be read (${e.error}).\n` +
    "Remove the cause and re-run next-step. If a plan version cannot be read, complete that plan step again first.",
};

// checkPlanImpact(sessionId, state, repoDir) -> the block reason, or null.
function checkPlanImpact(sessionId, state, repoDir) {
  const e = evaluatePlanImpact(sessionId, state, { repoDir });
  if (e.answer === "clear") return null;
  const exit = e.answer === "wait-plan" || !e.key ? "" : `\nThe user can settle this plan change instead:\n  ${userNoneSentinel(e.key)}`;
  return `workflow-gate: plan-impact (${e.answer}). ${NEEDED[e.answer](e)}${exit}`;
}

module.exports = { checkPlanImpact };
