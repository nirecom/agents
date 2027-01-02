"use strict";
// hooks/workflow-state/reentry/anchor.js — the point a step's reentry count restarts from (#3267 S1).
// The anchor is the step's max-seq event among: a reentry_approval, a step_reentry the reset gate
// approved, and an over-limit event of a known accept kind (a legacy accept_answer_used included,
// accept_answer never). The boundary between two release parts (#2581) is the anchor of every step; any other
// cycle_boundary, init, inherit and under-limit accepts are no anchor.

const { RESET_GATE_APPROVER } = require("./constants");
const { ASK_PROTECTED } = require("../../lib/sentinel-patterns/ask-protected");

const ANCHOR_ACCEPT_KINDS = Object.freeze(ASK_PROTECTED.filter((e) => e.acceptKind).map((e) => e.acceptKind));

function isAnchor(e, step) {
  if (!e || typeof e !== "object") return false;
  if (e.kind === "cycle_boundary") return e.reason === "release-part";
  if (e.step !== step) return false;
  if (e.kind === "reentry_approval") return true;
  if (e.kind === "step_reentry") return e.approved_by === RESET_GATE_APPROVER;
  return e.over_limit === true && e.kind !== "accept_answer" && ANCHOR_ACCEPT_KINDS.includes(e.accept);
}

// anchorOf(events, step) -> the anchor event, or null.
function anchorOf(events, step) {
  let best = null;
  for (const e of events || []) {
    if (!isAnchor(e, step)) continue;
    if (!best || (Number(e.seq) || 0) >= (Number(best.seq) || 0)) best = e;
  }
  return best;
}

// countSinceAnchor(events, step) -> the step_reentry events of step after its anchor (all of them with none).
function countSinceAnchor(events, step) {
  const a = anchorOf(events, step);
  const from = a ? Number(a.seq) || 0 : -Infinity;
  return (events || []).filter((e) => e && e.kind === "step_reentry" && e.step === step && (Number(e.seq) || 0) > from).length;
}

module.exports = { anchorOf, countSinceAnchor };
