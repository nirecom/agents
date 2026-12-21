"use strict";
// hooks/lib/confirm-continuation.js — the words the approval flow uses to move the model on: the
// Stop hooks, confirm-checkpoint.js and the approval handlers share them.

const PL = require("./plan-link");
const { memberRow, sentinelOf, stepForMember } = require("./presentation-members");
const { withConvLang } = require("./conv-lang");

const PR_LINK_COMMAND = 'node "$AGENTS_MAIN_ROOT/bin/pr-link" --session $CLAUDE_CODE_SESSION_ID';
const NEXT_STEP_GATE_COMMAND = 'node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --gate';
const CLOSE_TURN = "then end the turn without the approval echo; it is asked for next";

const isPlan = (member) => memberRow(member).kind === "plan";
const subjectOf = (member) => (isPlan(member) ? `the ${member} plan` : "the release PR");
const planLinkCommand = (member) => PL.PLAN_LINK_COMMAND.replace("<step>", stepForMember(member));

// presentPlanLine(sid, member) -> {line} | {reason}: the line of the plan as it is now, when that
// line may stand for the plan.
function presentPlanLine(sid, member) {
  const link = PL.resolvePlanLink(sid, member);
  if (!PL.receiptLinkOf(link)) return { reason: link.reason };
  return { line: PL.entryLine({ stage: member, ...link }) };
}

// sentinelReason(member) -> the continue asking for the member's approval sentinel and nothing else.
function sentinelReason(member) {
  return withConvLang(`[confirm-plan] continue: call the Bash tool now with exactly the command echo "<<WORKFLOW_${sentinelOf(member)}: {one-line summary}>>" and nothing else — ` +
    `${subjectOf(member)} is shown, and the same text written in your reply does not open the approval dialog.`);
}

// auditGateReason(member) -> the continue for a plan line shown before its pre-confirm audit ran.
function auditGateReason(member) {
  return withConvLang(`[confirm-plan] continue: ${subjectOf(member)} is shown, but its pre-confirm audit has not run — ` +
    `run ${NEXT_STEP_GATE_COMMAND} and follow its GATE_ACTION; the approval echo is asked for after the audit admits the plan.`);
}

// republishText(member, reason) -> how to get a URL line for a plan whose line cannot be built now.
function republishText(member, reason) {
  const why = PL.REASON_TEXT[reason] || "its link could not be resolved";
  return `${why}. Write the plan file again with the Edit or Write tool, which publishes it, then run ${planLinkCommand(member)} and write its line as-is in the reply`;
}

// showLineText(member, {line, reason}) -> what the model has to do to show the present version.
function showLineText(member, { line, reason }) {
  if (!isPlan(member)) return `run ${PR_LINK_COMMAND} and write its line as-is in the reply`;
  return line ? `write this line as-is in the reply: ${line}` : republishText(member, reason);
}

// showAgainReason(pending, shown) -> the continue for a turn that does not show the present version.
function showAgainReason(pending, shown) {
  return withConvLang(`[confirm-plan] continue: ${subjectOf(pending.member)} waits for approval, but this reply does not show its present version — ` +
    `${showLineText(pending.member, shown)};${CLOSE_TURN}.`);
}

const DENIED_WHY = Object.freeze({
  "not-presented": "its present version is not shown and asked for yet",
  "dialog-reached": "the dialog already opened for this version",
});

// echoDeniedReason(member, cause, shown) -> the refusal of an approval echo, with the way to the dialog.
function echoDeniedReason(member, cause, shown) {
  const head = `[confirm-plan] ${sentinelOf(member)} denied (${cause}): ${DENIED_WHY[cause] || "it could not be verified"}`;
  const line = shown.line ? `: ${shown.line}` : "";
  if (cause === "dialog-reached") {
    return withConvLang(`${head} — wait for the user's reply. To open it again in a later turn, show the line and end the turn${line}`);
  }
  const why = !isPlan(member) && shown.reason ? ` (${shown.reason})` : "";
  const show = shown.line ? `write this line as-is in the reply${line}` : showLineText(member, shown);
  return withConvLang(`${head}${why} — ${show}; ${CLOSE_TURN}.`);
}

// waitingNotice(pending, shown, why) -> the systemMessage for an approval that stands still.
function waitingNotice(pending, shown, why) {
  const what = pending.member ? subjectOf(pending.member) : "an approval";
  const line = shown && shown.line ? `\n${shown.line}` : "";
  const next = !pending.member || line ? "" : isPlan(pending.member)
    ? ` Show its line with ${planLinkCommand(pending.member)}.` : ` To go on, ${showLineText(pending.member, {})}.`;
  return withConvLang(`[confirm-plan] ${what}: the approval dialog has not been reached${why ? ` (${why})` : ""}.${next} ` +
    `Reply to let the session go on.${line}`);
}

module.exports = { presentPlanLine, sentinelReason, auditGateReason, showAgainReason, echoDeniedReason, waitingNotice };
