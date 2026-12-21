"use strict";
// hooks/lib/presentation-members.js — the member table of the approval flow (#2935): what is
// presented before an approval sentinel. The plan members (intent / outline / detail) come from
// PLAN_STEP_TABLE; user_verification is the release's PR. Each row holds the artifact kind (plan /
// pr), the label its URL line starts with (the plan artifact name, or `pr`) and the workflow step it
// approves.
// The sentinel name is not held here: sentinelOf reads the ask-protected SSOT's `presents` on each
// call, so a member with no sentinel reads null and is simply not presented.

const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");

const ROWS = Object.freeze(Object.entries(PLAN_STEP_TABLE).map(([step, row]) => Object.freeze({
  member: row.suffix, kind: "plan", label: row.suffix, step,
})).concat([Object.freeze({
  member: "user_verification", kind: "pr", label: "pr", step: "user_verification",
})]));

const MEMBERS = Object.freeze(ROWS.map((r) => r.member));

const memberRow = (member) => ROWS.find((r) => r.member === member) || null;

// memberForStep(step) -> the member the workflow step approves, or null.
const memberForStep = (step) => {
  const r = ROWS.find((x) => x.step === step);
  return r ? r.member : null;
};

// stepForMember(member) -> the workflow step that approves the member, or null.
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

module.exports = { ROWS, MEMBERS, memberRow, memberForStep, stepForMember, sentinelOf };
