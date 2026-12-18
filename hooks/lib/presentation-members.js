"use strict";
// hooks/lib/presentation-members.js — the member table of the approval flow (#2935): what is
// presented before an approval sentinel. The plan members (intent / outline / detail) come from
// PLAN_STEP_TABLE; user_verification is the release's PR. Each row holds the artifact kind (plan /
// pr), the label its URL line starts with (the plan artifact name, or `pr`), the identity kind
// (`content` -> {contentSha}, `pr-head` -> {headSha}) and the workflow step whose receipt it keys.
// The sentinel name is not held here: sentinelOf reads the ask-protected SSOT's `presents` on each
// call, so a member with no sentinel reads null and is simply not presented.

const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");

const ROWS = Object.freeze(Object.entries(PLAN_STEP_TABLE).map(([step, row]) => Object.freeze({
  member: row.suffix, kind: "plan", label: row.suffix, identityKind: "content", step,
})).concat([Object.freeze({
  member: "user_verification", kind: "pr", label: "pr", identityKind: "pr-head", step: "user_verification",
})]));

const MEMBERS = Object.freeze(ROWS.map((r) => r.member));
const LABELS = Object.freeze(ROWS.map((r) => r.label));

const memberRow = (member) => ROWS.find((r) => r.member === member) || null;

// memberForStep(step) -> the member whose receipt the workflow step keys, or null.
const memberForStep = (step) => {
  const r = ROWS.find((x) => x.step === step);
  return r ? r.member : null;
};

// stepForMember(member) -> the workflow step keying the member's receipt, or null.
const stepForMember = (member) => {
  const r = memberRow(member);
  return r ? r.step : null;
};

// sentinelOf(member) -> the ask-protected name (without WORKFLOW_) whose `presents` is member, or null.
function sentinelOf(member) {
  if (typeof member !== "string" || !member || !memberRow(member)) return null;
  try {
    const { ASK_PROTECTED } = require("./sentinel-patterns/ask-protected");
    const hit = ASK_PROTECTED.find((e) => e.presents === member);
    return hit ? hit.name : null;
  } catch (_) {
    return null;
  }
}

// currentMember(sid) -> the member whose sentinel the session awaits now, or null (#2935 S6). The
// first plan step not settled names a plan member; once every plan step is settled, the first step
// not settled after them names a member only when it is a member's step (user_verification). Like
// the plan-only form it replaces, it reads the state file and does not re-judge approvals.
function currentMember(sid) {
  try {
    const { readState, isSettledStatus } = require("../workflow-state/state-io");
    const { effectiveStatus } = require("../workflow-state/effective-state");
    const state = readState(sid);
    if (!state || !state.steps) return null;
    const profile = require("../workflow-state/session-profile").resolveSessionProfile(state, sid);
    const settled = (step) => {
      const entry = state.steps[step];
      return isSettledStatus(effectiveStatus(step, (entry && entry.status) || "pending", profile));
    };
    for (const [step, row] of Object.entries(PLAN_STEP_TABLE)) if (!settled(step)) return row.suffix;
    const order = require("../workflow-state/step-table").stepNames();
    const planSteps = Object.keys(PLAN_STEP_TABLE);
    const after = order.slice(Math.max(...planSteps.map((s) => order.indexOf(s))) + 1);
    const first = after.find((step) => !settled(step));
    return first ? memberForStep(first) : null;
  } catch (_) {
    return null;
  }
}

module.exports = { ROWS, MEMBERS, LABELS, memberRow, memberForStep, stepForMember, sentinelOf, currentMember };
