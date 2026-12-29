"use strict";
// hooks/lib/presentation-turn/block-reasons.js — the Stop guard's two checks of a plan's content and
// of the turn after its CONFIRM: the re-lint (plan-size / plan-lang) and the missing follow-up.

const path = require("path");
const SP = require("../sentinel-patterns");
const RF = require("./reapproval-follow-up");
const { rowFor, stepForSuffix } = require("../../workflow-state/plan-step-table");

// The table's next skill for a plan artifact name; detail may also branch straight to BRANCHING_COMPLETE.
function nextSkillFor(stage) {
  const row = rowFor(stepForSuffix(stage));
  return row ? row.nextSkill : null;
}

// Whether the tool_result answering tool_use `id` reports an error (a denied echo).
function resultIsError(entries, id) {
  if (typeof id !== "string" || !id) return false;
  for (const e of entries) {
    const c = e && e.type === "user" && e.message && e.message.content;
    if (!Array.isArray(c)) continue;
    for (const it of c) {
      if (it && it.type === "tool_result" && it.tool_use_id === id) return it.is_error === true;
    }
  }
  return false;
}

// The stage's plan is over HARD (#2631) or violates PLAN_LANG (#2278): Layer 2 and the
// presentation share it. -> {kind: "plan-size"|"plan-lang", reason} | null, size first.
function planRelintReason(sid, stage) {
  const { relintPlanArtifact, formatPlanLangViolations } = require("../plan-artifact-lang");
  const relint = relintPlanArtifact(sid, stage);
  if (relint.skipped !== null) return null;
  const size = relint.size;
  if (size && size.verdict === "hard" && require("../size-session-gate").sizeCheckState(sid) !== "exempt") {
    return { kind: "plan-size", reason: "[confirm-plan] Layer 2/plan-size: " + path.basename(relint.artifactPath) + " is " +
      size.value + " " + size.unit + ", over HARD " + size.hard + " — compress it below HARD (send it back to the planner) before CONFIRM_" +
      stage.toUpperCase() + "; limits: rules/coding/file-split.md" };
  }
  if (relint.violations.length === 0) return null;
  return { kind: "plan-lang", reason: "[confirm-plan] Layer 2/plan-lang: " + path.basename(relint.artifactPath) +
    " violates plan-artifact language/heading rules (PLAN_LANG=" + relint.policy + ", " +
    relint.violations.length + " line(s)) — fix body language and use canonical English schema headings before CONFIRM_" +
    stage.toUpperCase() + ":\n" + formatPlanLangViolations(relint.violations).join("\n") };
}

function layer2Reason(sid, content, entries) {
  const reapproval = RF.isReapproval(sid);
  const operations = reapproval ? RF.operationsAfterApproval(entries, (id) => resultIsError(entries, id)) : null;
  if (operations) {
    const relint = planRelintReason(sid, "intent");
    const reason = relint ? relint.reason : RF.followUpReason(sid, operations);
    if (reason) return reason;
  }
  let confirmIdx = -1;
  let stage = null;
  for (let i = 0; i < content.length; i++) {
    const item = content[i];
    if (!item || item.type !== "tool_use" || item.name !== "Bash") continue;
    const c = item.input && item.input.command;
    if (typeof c !== "string") continue;
    stage = SP.CONFIRM_INTENT_RE_DQ.test(c) ? "intent" : SP.CONFIRM_OUTLINE_RE_DQ.test(c) ? "outline"
      : SP.CONFIRM_DETAIL_RE_DQ.test(c) ? "detail" : null;
    if (stage === "intent" && reapproval) stage = null;
    if (stage) { confirmIdx = i; break; }
  }
  if (confirmIdx === -1) return null;
  if (resultIsError(entries, content[confirmIdx].id)) return null;
  // Re-lint the confirmed artifact before the follow-up check: a non-compliant plan must be
  // rewritten, not merely continued (#2278).
  const relint = planRelintReason(sid, stage);
  if (relint) return relint.reason;
  const nextSkill = nextSkillFor(stage);
  for (let i = confirmIdx + 1; i < content.length; i++) {
    const item = content[i];
    if (!item || item.type !== "tool_use") continue;
    if (item.name === "Skill" && item.input && typeof item.input.skill === "string" &&
        nextSkill && item.input.skill.includes(nextSkill)) return null;
    if (stage === "detail" && item.name === "Bash" && item.input && typeof item.input.command === "string"
        && item.input.command.includes("WORKFLOW_BRANCHING_COMPLETE")) return null;
  }
  // #871: a found follow-up may later markStep(sid, stage, "complete") here.
  const hint = nextSkill ? nextSkill + (stage === "detail" ? " or WORKFLOW_BRANCHING_COMPLETE" : "") : "";
  return "[confirm-plan] Layer 2/follow-up: stage-valid follow-up Skill not found after CONFIRM_" +
    stage.toUpperCase() + (hint ? " — invoke " + hint : "");
}

module.exports = { planRelintReason, layer2Reason };
