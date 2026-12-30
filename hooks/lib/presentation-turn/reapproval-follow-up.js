"use strict";
// hooks/lib/presentation-turn/reapproval-follow-up.js — an intent approved again while a later step is
// under way (#3314): which operations return the session to the step it was stopped at, or start the
// plan-impact judgment next-step asks for first (#2929).

const SP = require("../sentinel-patterns");
const { tokenizeSegments, baseName } = require("../workflow-driver-commands");
const { isLookaheadDispatchTool } = require("../step-in-flight-policy");

const RERUN_CLIS = ["check-glossary-provenance", "review-doc-glossary", "glossary-promote"];
const REVIEW_STEPS = ["review_tests", "review_security", "review_docs"];
const SCRIPT_RUNNERS = ["node", "bash"];

// isReapproval(sid): whether `outline` or any step after it has left `pending`. An unreadable state is a first approval.
function isReapproval(sid) {
  try {
    const { VALID_STEPS, readState } = require("../../workflow-state/state-io");
    const steps = (readState(sid) || {}).steps || {};
    return VALID_STEPS.slice(VALID_STEPS.indexOf("outline"))
      .some((s) => ((steps[s] && steps[s].status) || "pending") !== "pending");
  } catch {
    return false;
  }
}

// toolUsesOf(entries) -> every tool_use of the current turn, in order.
function toolUsesOf(entries) {
  const { splitTurns } = require("../transcript-reader");
  const out = [];
  for (const e of splitTurns(entries).currentTurnEntries) {
    const c = e && e.type === "assistant" && e.message && e.message.content;
    if (Array.isArray(c)) out.push(...c.filter((it) => it && it.type === "tool_use"));
  }
  return out;
}

const commandOf = (item) => (item.name === "Bash" && item.input && typeof item.input.command === "string" ? item.input.command : null);

// programOf(tokens) -> {name, args} of the program the segment runs, not of a file it only names.
function programOf(tokens) {
  const at = SCRIPT_RUNNERS.includes(baseName(tokens[0])) ? 1 : 0;
  return { name: tokens[at] === undefined ? "" : baseName(tokens[at]), args: tokens.slice(at + 1) };
}

function stepArgOf(args) {
  const joined = args.find((a) => a.startsWith("--step="));
  if (joined) return joined.slice("--step=".length);
  const i = args.indexOf("--step");
  return i === -1 ? "" : args[i + 1] || "";
}

function rerunsCheck(command, currentStep) {
  return tokenizeSegments(command).some((tokens) => {
    const { name, args } = programOf(tokens);
    if (RERUN_CLIS.includes(name)) return true;
    if (name === "concern-ledger") return args[0] === "accept";
    if (name !== "check-glossary-drift") return false;
    const step = stepArgOf(args);
    return step !== "" && step !== "clarify_intent" && (REVIEW_STEPS.includes(step) || step === currentStep);
  });
}

// Whether the plan-impact judgment is still due; a state that cannot be evaluated reads as not due.
function judgmentDue(sid) {
  try {
    const state = require("../../workflow-state/state-io").readState(sid);
    const { resolveSessionWorktreePath } = require("../../workflow-state/resolve-worktree-path");
    const { toWindowsPath } = require("../branch-diff");
    const repoDir = toWindowsPath(resolveSessionWorktreePath(sid) || state.cwd || process.cwd());
    return require("../../workflow-state/plan-impact/evaluate").evaluatePlanImpact(sid, state, { repoDir }).answer === "judge";
  } catch {
    return false;
  }
}

function isFollowUp(sid, item, currentStep) {
  if (isLookaheadDispatchTool(item.name)) {
    const agent = String((item.input && item.input.subagent_type) || "").split(":").pop();
    return agent === "plan-impact-judge" && judgmentDue(sid);
  }
  if (item.name === "Skill") {
    const asked = String((item.input && item.input.skill) || "").split(":").pop();
    const skill = require("../../../bin/workflow/lib/next-step/steps").STEP_TO_SKILL[currentStep];
    return Boolean(skill) && asked === skill;
  }
  const command = commandOf(item);
  if (command === null) return false;
  if (currentStep === "branching_complete" && /^\s*echo\s+"<<WORKFLOW_BRANCHING_COMPLETE:/.test(command)) return true;
  return rerunsCheck(command, currentStep);
}

// operationsAfterApproval(entries, isRefused) -> the tool_uses after the turn's last accepted
// CONFIRM_INTENT echo, or null when the turn holds none.
function operationsAfterApproval(entries, isRefused) {
  const uses = toolUsesOf(entries);
  for (let i = uses.length - 1; i >= 0; i--) {
    const command = commandOf(uses[i]);
    if (command !== null && SP.CONFIRM_INTENT_RE_DQ.test(command) && !isRefused(uses[i].id)) return uses.slice(i + 1);
  }
  return null;
}

// followUpReason(sid, operations) -> the block reason, or null when one operation returns to the step.
function followUpReason(sid, operations) {
  const currentStep = require("../../workflow-state/current-step").resolveCurrentEffectiveStep(sid);
  if (operations.some((item) => isFollowUp(sid, item, currentStep))) return null;
  return "[confirm-plan] Layer 2/follow-up: the intent was approved again while a later step is under way, and nothing after it returns to that step" +
    " — run the check that stopped once more, or run next-step to see the current step and continue it" +
    (currentStep ? " (now: " + currentStep + ")" : "");
}

module.exports = { isReapproval, operationsAfterApproval, followUpReason };
