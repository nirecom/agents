"use strict";
// hooks/lib/presentation-turn.js — the one judgment of a plan presentation turn (#2936), shared by
// the Stop guard (hooks/stop-confirm-plan-guard.js) and any later caller that must reach the same
// verdict on the same tail. It takes no stop_hook_active / active / input: what only Stop does
// (carryMark, the unblocked notice, spending the markers) stays with the Stop guard.

const path = require("path");
const { firstBlock } = require("./presentation-turn/block-reasons");
const { readinessForFrom, presentable } = require("./presentation-readiness");

const PROBE_RESERVE_MS = 500;

// probesFor(deadline, {seedGates}) -> {plansDir, gateFor, linkFor, readinessFor}: one gate probe per
// step within the budget (a spent budget reads ERROR, treated as ON), one git lookup per plan file
// and one stageReadiness per sid and step (#2961), shared by every check. gateFor takes the workflow
// step; seedGates ({step: gate}) are gates already known, not probed again.
function probesFor(deadline, { seedGates, sid } = {}) {
  const { getWorkflowPlansDir } = require("./workflow-plans-dir");
  const { planGateState } = require("./confirm-gate/plan-gate");
  const { NEXT_STEP_GATE_PROBE_TIMEOUT_MS } = require("../../bin/workflow/lib/next-step/gate-line");
  const gates = Object.assign({}, seedGates && typeof seedGates === "object" ? seedGates : {});
  const gateFor = (step) => {
    if (!(step in gates)) {
      const timeoutMs = Math.min(NEXT_STEP_GATE_PROBE_TIMEOUT_MS, deadline - Date.now() - PROBE_RESERVE_MS);
      gates[step] = planGateState(step, { timeoutMs });
    }
    return gates[step];
  };
  const plansDir = getWorkflowPlansDir();
  return { plansDir, gateFor, linkFor: (absPath) => recordLinkFor(sid, absPath), readinessFor: readinessForFrom(gateFor) };
}

// recordLinkFor(sid, absPath) -> the link of the presentation record of the plan member whose
// approval artifact is absPath (#2935: the writer resolved it outside the Stop), {unrecorded: true}
// when there is no such record: the Stop resolves no link itself, so an unrecorded plan reads as not
// shown (plan-link-turn-check shown) and the plan-link reason asks for the line again.
function recordLinkFor(sid, absPath) {
  try {
    const { PLAN_ARTIFACT_NAMES } = require("../workflow-state/plan-step-table");
    const { approvalArtifactPath, samePath } = require("./presentation-receipt");
    const { readRecord } = require("./presentation-record");
    for (const member of PLAN_ARTIFACT_NAMES) {
      if (!samePath(path.resolve(absPath), approvalArtifactPath(sid, member))) continue;
      const rec = readRecord(sid, member);
      if (rec && rec.link && typeof rec.link === "object") return Object.assign({}, rec.link);
    }
  } catch (_) { /* no record link */ }
  return { unrecorded: true };
}

// judgePresentationTurn({sid, tail, markers, plansDir, gateFor, linkFor, readinessFor}) -> {block,
// presented, anchorUuid}: the plans the tail presents, the first block reason (or null) and the uuid
// of the entry holding the last text block ("" when none). The duty side (plan-link) and the
// presented side read the one readinessFor, so they cannot disagree on a mid-turn.
function judgePresentationTurn({ sid, tail, markers, plansDir, gateFor, linkFor, readinessFor }) {
  const CC = require("./confirm-continuation");
  const rf = typeof readinessFor === "function" ? readinessFor : readinessForFrom(gateFor);
  const ctx = { sid, tail, markers: Array.isArray(markers) ? markers : [], plansDir, gateFor, linkFor, readinessFor: rf };
  const presented = CC.presentedArtifacts({ sid, tail, plansDir, gateFor, linkFor, readinessFor: rf });
  const block = firstBlock(ctx, presented);
  const anchorUuid = tail.lastTextEntry ? tail.lastTextEntry.uuid : "";
  return { block, presented, anchorUuid };
}

module.exports = { PROBE_RESERVE_MS, probesFor, judgePresentationTurn, presentable };
