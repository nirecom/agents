"use strict";
// hooks/lib/confirm-continuation.js — which plan artifacts a turn presented (#2650, #2729), for the
// Stop hook (stop-confirm-plan-guard.js), plus the wording it and confirm-checkpoint.js share.
// A plan is presented when the turn's last assistant entry is text only and its last text block
// closes on a run of plan-link lines holding the plan's line, while its step is unapproved, the
// step's gate is not OFF and its readiness makes the turn a plan presentation turn. The Stop hook turns a presentation into a receipt
// (hooks/lib/presentation-receipt.js); confirm-checkpoint reads the transcript only to recover a
// receipt a killed Stop left unwritten (confirm-checkpoint/receipt-recovery.js, #2936).
// The presented list and the wording are keyed by the plan artifact name; the gate lookup is keyed
// by the step (#2820), so each artifact is converted once with stepForSuffix.

const fs = require("fs");
const PL = require("./plan-link");
const { inTrailingLinkRun } = require("./plan-link-turn-check");
const { approvalArtifactPath } = require("./presentation-receipt");
const { planGateState } = require("./confirm-gate/plan-gate");
const { PLAN_ARTIFACT_NAMES, stepForSuffix } = require("../workflow-state/plan-step-table");
const { NEXT_STEP_GATE_PROBE_TIMEOUT_MS } = require("../../bin/workflow/lib/next-step/gate-line");
const { withConvLang } = require("./conv-lang");
const { NO_RECEIPT_HINT } = require("./no-receipt-hint");

function textOnlyAnchor(tail) {
  const t = tail || {};
  const anchor = t.lastTextEntry;
  if (!anchor || typeof anchor.uuid !== "string" || !anchor.uuid || anchor !== t.lastAssistantEntry) return null;
  const c = anchor.message && anchor.message.content;
  if (!Array.isArray(c) || c.some((it) => it && it.type === "tool_use")) return null;
  return anchor;
}

// gateForFrom(timeoutMsFor) -> step -> gate, probing each step at most once within the budget.
function gateForFrom(timeoutMsFor) {
  const memo = {};
  return (step) => {
    if (!(step in memo)) {
      const timeoutMs = typeof timeoutMsFor === "function" ? timeoutMsFor() : NEXT_STEP_GATE_PROBE_TIMEOUT_MS;
      memo[step] = planGateState(step, { timeoutMs });
    }
    return memo[step];
  };
}

// presentedArtifactsOfText({sid, lastText, stages, timeoutMsFor, gateFor, readinessFor}) ->
// [{stage, absPath, reason, receiptLink, record}] among `stages` (plan artifact names, which are the
// member names), judging `lastText` as the turn's last text block. A plan is presented when its
// presentation record of the current prompt turn (#2935, written by bin/plan-link or the
// after-write) is unspent and its line closes the text: the Stop hashes no file and resolves no
// link (#2791). gateFor (step -> gate) shares one probe per step; without it the gate is probed
// within timeoutMsFor(). receiptLink is null when the record's link may not stand for the plan.
// readinessFor (sid, step -> state, #2961) drops a stage that is not presentable.
function presentedArtifactsOfText({ sid, lastText, stages, timeoutMsFor, gateFor, readinessFor } = {}) {
  if (typeof lastText !== "string" || !lastText || !Array.isArray(stages)) return [];
  const gate = typeof gateFor === "function" ? gateFor : gateForFrom(timeoutMsFor);
  const RD = require("./presentation-readiness");
  const readiness = typeof readinessFor === "function" ? readinessFor : RD.readinessForFrom(gate);
  const { checkPlanApproval } = require("../workflow-state/plan-approval-check");
  const { readRecord } = require("./presentation-record");
  const turn = require("./prompt-turn-id").readPromptTurn(sid);
  const turnId = turn ? turn.turnId : null;
  const out = [];
  for (const artifact of PLAN_ARTIFACT_NAMES) {
    if (!stages.includes(artifact)) continue;
    const record = readRecord(sid, artifact);
    if (!record || (typeof record.spentAt === "string" && record.spentAt) || record.turnId !== turnId) continue;
    const absPath = approvalArtifactPath(sid, artifact);
    if (!absPath || !fs.existsSync(absPath)) continue;
    const link = record.link || {};
    if (!inTrailingLinkRun(lastText, Object.assign({ stage: artifact }, link))) continue;
    const step = stepForSuffix(artifact);
    const g = gate(step);
    if (g === "OFF") continue;
    if (checkPlanApproval(sid, step, { gate: g }).verdict !== "unapproved") continue;
    if (!RD.presentable(readiness(sid, step))) continue;
    out.push({ stage: artifact, absPath, reason: link.reason || null, receiptLink: PL.receiptLinkOf(link), record });
  }
  return out;
}

// presentedArtifacts({sid, tail, timeoutMsFor, gateFor, readinessFor}): presentedArtifactsOfText over
// every plan artifact, for a tail whose last assistant entry is its text-only last text entry.
function presentedArtifacts({ sid, tail, timeoutMsFor, gateFor, readinessFor } = {}) {
  if (!textOnlyAnchor(tail)) return [];
  return presentedArtifactsOfText({ sid, lastText: tail.lastTextBlock, stages: PLAN_ARTIFACT_NAMES, timeoutMsFor, gateFor, readinessFor });
}

// continuationArtifact(presented, current) -> the member the Stop hook asks to echo, or null: only
// the current member (currentMember), and only when this turn formed its receipt (#2935 S6). A
// receipt of another member keeps its one continue for the turn its member is current.
function continuationArtifact(presented, current) {
  const linked = (Array.isArray(presented) ? presented : []).filter((p) => p && p.receiptLink);
  return current && linked.some((p) => p.stage === current) ? current : null;
}

// continueReason(member) -> the continue asking for the member's sentinel (sentinelOf, the
// ask-protected SSOT), or null when the member has none.
function continueReason(member) {
  const name = require("./presentation-members").sentinelOf(member);
  if (!name) return null;
  const what = member === "user_verification" ? "the release check" : "the presentation";
  return withConvLang(`[confirm-plan] continue: as your next message, emit only echo "<<WORKFLOW_${name}: {one-line summary}>>" — ${what} is recorded, so the approval dialog follows.`);
}

const CAUSE_TEXT = {
  "not-last": "its plan-link line is followed by other text, so the line did not close the turn",
  unpublished: "it is not published yet although this environment can publish it — rewrite it through the plan-sync path (the Write or Edit tool on the plan file) and present it only once its URL line is available",
  "no-receipt": "no presentation of it is on record and the previous turn does not show one; " + NO_RECEIPT_HINT,
  "unreadable-receipt": "its presentation receipt cannot be read",
  path: "the presented file is not the plan being approved",
  link: "the link shown then differs from the plan's link now",
  content: "the plan changed after it was presented",
  "unverifiable-session": "the session cannot be identified",
  "unverifiable-artifact": "the plan file being approved cannot be found",
  "unverifiable-link": "the plan's link cannot be resolved",
  "unverifiable-content": "the plan file cannot be read",
  "check-threw": "the presentation check could not complete",
  "spend-failed": "its presentation record could not be marked spent, so the approval is refused",
};

// The release's PR (member user_verification): the identity is the PR head SHA, presented by bin/pr-link.
const PR_CAUSE_TEXT = {
  content: "the PR head moved after it was presented (a new commit, amend or rebase)",
  "no-receipt": "no presentation of the PR is on record",
  "unverifiable-head": "the PR head cannot be read from the forge now",
};
const PR_LINK_COMMAND = 'node "$AGENTS_MAIN_ROOT/bin/pr-link" --session $CLAUDE_CODE_SESSION_ID';

// presentAgainReason(member, cause) -> the Stop block and the CONFIRM / USER_VERIFIED deny reason, shared.
function presentAgainReason(artifact, cause) {
  if (artifact === "user_verification") {
    const why = PR_CAUSE_TEXT[cause] || CAUSE_TEXT[cause] || PR_CAUSE_TEXT["no-receipt"];
    return withConvLang(`[confirm-plan] present the release PR again (${cause}): ${why}. ` +
      `Run ${PR_LINK_COMMAND}, end the last text block of the turn with its pr: line as-is, with no text after ` +
      "the line, and close the turn. When the turn end then returns \"[confirm-plan] continue:\", emit only the " +
      "USER_VERIFIED echo as your next message; without that prompt, echo it after the user's reply.");
  }
  const why = CAUSE_TEXT[cause] || CAUSE_TEXT["no-receipt"];
  return withConvLang(`[confirm-plan] present the ${artifact} plan again (${cause}): ${why}. ` +
    `Run ${PL.PLAN_LINK_COMMAND.replace("<step>", stepForSuffix(artifact))}, end the last text block of the turn with its output as-is, ` +
    "with no text after the line, and close the turn. When the turn end then returns \"[confirm-plan] continue:\", " +
    "emit only the CONFIRM echo as your next message; without that prompt, echo the CONFIRM after the user's reply.");
}

module.exports = { presentedArtifacts, presentedArtifactsOfText, continuationArtifact, continueReason, presentAgainReason, PR_LINK_COMMAND };
