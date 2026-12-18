"use strict";
// hooks/stop-confirm-plan-guard/settle.js — how the Stop guard ends a turn it did not block: the
// presentation receipts it forms from presentation records (#2935, hooks/lib/record-to-receipt.js),
// the undecidable tail's partial record (#2771), the notice for a plan left unrecorded, and the one
// continue of the current member (#2729). Moved out of the entry (#2936).

const fs = require("fs");
const { planRelintReason } = require("../lib/presentation-turn/block-reasons");
const { PROBE_RESERVE_MS, probesFor } = require("../lib/presentation-turn");
const { readinessForFrom, presentable } = require("../lib/presentation-readiness");
const { PLAN_ARTIFACT_NAMES, stepForSuffix } = require("../workflow-state/plan-step-table");

// recordReceipts(sid, presented, anchorUuid, {anchorTs, undecidable}) -> {written, failed}: one
// receipt per presented member that has a receipt link, its identity taken from the record version
// on record at the anchor (pickVersion), or from a uniform record when the tail is undecidable
// (#2791). A member whose receipt cannot be formed loses its stale receipt. presented and failed hold
// member names (plan artifact names for the plans); the receipt is keyed by the step.
function recordReceipts(sid, presented, anchorUuid, { anchorTs, undecidable } = {}) {
  const PR = require("../lib/presentation-receipt");
  const RT = require("../lib/record-to-receipt");
  const { stepForMember } = require("../lib/presentation-members");
  const written = [];
  const failed = [];
  for (const p of presented) {
    const version = p.record ? (undecidable ? RT.uniformVersion(p.record) : RT.pickVersion(p.record, anchorTs)) : null;
    const ok = p.receiptLink && version && RT.formReceipt(sid, p.stage, p.record, version, anchorUuid);
    if (ok) {
      written.push(p);
    } else {
      PR.discardReceipt(sid, stepForMember(p.stage));
      failed.push(p.stage);
    }
  }
  return { written, failed };
}

// recordPr({sid, text, anchorUuid, anchorTs, undecidable}) -> {written, failed}: the release PR's
// presentation of the current prompt turn (bin/pr-link's record), in the shape recordReceipts returns.
function recordPr({ sid, text, anchorUuid, anchorTs, undecidable }) {
  const written = [];
  const failed = [];
  try {
    const RT = require("../lib/record-to-receipt");
    const turn = require("../lib/prompt-turn-id").readPromptTurn(sid);
    const turnId = turn ? turn.turnId : null;
    for (const r of RT.convertTurn({ sid, text, members: ["user_verification"], turnId, anchorUuid, anchorTs, undecidable })) {
      if (r.written) written.push({ stage: r.member, record: r.record, receiptLink: RT.receiptLinkOf(r.member, r.record) });
      else failed.push(r.member);
    }
  } catch (_) { /* the PR receipt is formed again on its next presentation */ }
  return { written, failed };
}

function appendNotice(sid, detail) {
  try {
    require("../lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "notice", detail: `stop-confirm-plan-guard: ${detail}`, reporter: "stop-confirm-plan-guard",
    });
  } catch (_) { /* the finding is advisory */ }
}

// Under stop_hook_active a block is not emitted, so a Gap 5 or unpublished hit is left for the supervisor.
function recordUnblocked(sid, block) {
  if (!block || (block.kind !== "not-last" && block.kind !== "unpublished")) return;
  appendNotice(sid, `${block.kind} presentation passed unblocked (stop_hook_active); no receipt recorded for this turn; earlier receipts kept`);
}

// recordUndecidable({sid, input, tail, markers, deadline, active, probes}) -> {unrecorded, written}:
// unrecorded is the failed writes plus every plan whose step's gate is not OFF that may have been
// presented but got no receipt; written is the presented members recorded. Only a member the real
// final message (last_assistant_message) closes on is recorded: with the anchored entry's uuid when
// an anchored text entry also presents it, otherwise with anchorUuid "" (no anchor, or final-only).
// The tail cannot order the line against the record's writes, so only a record whose versions share
// one identity forms a receipt (uniformVersion). A plan that is over HARD, violates PLAN_LANG or is
// unpublished is left unrecorded with its earlier receipt untouched, as the decidable path would
// block it. probes defaults to probesFor(deadline, {sid}); a caller may pass its own
// {plansDir, gateFor, linkFor} to observe the step keys gateFor receives.
function recordUndecidable({ sid, input, tail, markers, deadline, active, probes: given }) {
  void active;
  const UD = require("./undecidable");
  const CC = require("../lib/confirm-continuation");
  const maybe = UD.mayHavePresented({ sid, markers, input });
  if (deadline - Date.now() < PROBE_RESERVE_MS) return { unrecorded: maybe, written: [] };
  const base = given || probesFor(deadline, { sid });
  // Caller probes without readinessFor get the shared fallback, so the presented side and the
  // unwritten filter below read one memo (#2961).
  const probes = typeof base.readinessFor === "function" ? base
    : Object.assign({}, base, { readinessFor: readinessForFrom(base.gateFor) });
  const anchored = UD.anchoredTailOf(tail);
  const inFinal = CC.presentedArtifactsOfText(Object.assign({ sid, lastText: input.last_assistant_message, stages: PLAN_ARTIFACT_NAMES }, probes));
  const fromTail = anchored ? CC.presentedArtifacts(Object.assign({ sid, tail: anchored }, probes)) : [];
  const finalStages = inFinal.map((p) => p.stage);
  const tailStages = fromTail.map((p) => p.stage);
  const presented = [...fromTail.filter((p) => finalStages.includes(p.stage)), ...inFinal.filter((p) => !tailStages.includes(p.stage))];
  const relintBlocked = presented.filter((p) => planRelintReason(sid, p.stage)).map((p) => p.stage);
  const unpublished = presented.filter((p) => !p.receiptLink && !relintBlocked.includes(p.stage)).map((p) => p.stage);
  const recordable = presented.filter((p) => !relintBlocked.includes(p.stage) && !unpublished.includes(p.stage));
  const anchorUuid = anchored ? anchored.lastTextEntry.uuid : "";
  const both = recordReceipts(sid, recordable.filter((p) => tailStages.includes(p.stage)), anchorUuid, { undecidable: true });
  const finalOnly = recordReceipts(sid, recordable.filter((p) => !tailStages.includes(p.stage)), "", { undecidable: true });
  const pr = recordPr({ sid, text: input.last_assistant_message, anchorUuid: "", undecidable: true });
  const failed = [...both.failed, ...finalOnly.failed, ...pr.failed];
  const written = [...both.written, ...finalOnly.written, ...pr.written];
  const writtenStages = written.map((p) => p.stage);
  // mayHavePresented answers plan artifact names; the gate is keyed by the step.
  // A stage that is not presentable was written in a mid-turn: no receipt was owed.
  const unwritten = maybe.filter((stage) => !writtenStages.includes(stage) && probes.gateFor(stepForSuffix(stage)) !== "OFF" &&
    presentable(probes.readinessFor(sid, stepForSuffix(stage))));
  return { unrecorded: [...new Set([...relintBlocked, ...unpublished, ...failed, ...unwritten])], written };
}

function mayHavePresented(sid, markers, input) {
  try {
    return require("./undecidable").mayHavePresented({ sid, markers, input });
  } catch (_) {
    return [];
  }
}

function emitBlock(reason, systemMessage) {
  process.stdout.write(JSON.stringify(Object.assign({ decision: "block", reason }, systemMessage ? { systemMessage } : {})));
  process.exit(2);
}

// settleStop: notify on every Stop that leaves a plan unrecorded, spend the markers outside
// stop_hook_active, then continue the current member once (the receipt's continuedAt caps it; a
// new record of a later prompt turn starts uncontinued, #2935 b2). Order: receipts written -> mark
// checked -> mark written -> continue with the notice. Every other exit is finish(), which still
// carries the notice. undecidable ({input, tail}) gates the continue on tailAllowsContinue.
function settleStop(sid, active, { unrecorded, written }, TM, undecidable, deadline) {
  const UD = require("./undecidable");
  const notice = unrecorded.length > 0 ? UD.noticeFor(unrecorded) : "";
  if (notice) appendNotice(sid, `presentation receipt not recorded for ${unrecorded.join(", ")}; the user was notified`);
  const finish = () => {
    if (notice) {
      try { fs.writeSync(1, JSON.stringify({ systemMessage: notice })); } catch (_) { /* the notice is advisory */ }
    }
    process.exit(0);
  };
  if (!active) TM.readAndDeleteTurnMarkers(sid);
  void written;
  const CC = require("../lib/confirm-continuation");
  const PR = require("../lib/presentation-receipt");
  const PM = require("../lib/presentation-members");
  // Only the current member continues: a receipt of this turn (written) or one still owed (b3; a
  // receipt left by a cut-short Stop or recovered from an earlier turn). A current member that failed
  // to record must not take the continue from an earlier receipt.
  const member = PM.currentMember(sid);
  if (!member || unrecorded.includes(member)) finish();
  if (!PR.owesContinue(sid, member)) finish();
  if (undecidable && !UD.tailAllowsContinue(undecidable.tail, undecidable.input, deadline)) finish();
  const reason = CC.continueReason(member);
  if (!reason || !PR.markContinued(sid, PM.stepForMember(member))) finish();
  emitBlock(reason, notice);
}

module.exports = { recordReceipts, recordPr, recordUndecidable, recordUnblocked, mayHavePresented, settleStop, emitBlock };
