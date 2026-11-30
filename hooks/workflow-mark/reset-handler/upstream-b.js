"use strict";
// The B-record side of a RESET_FROM_<target> (#3170 S5-2), evaluated inside the reset's append lock.
// When the gate skipped the structural ask on a B record for this call (an upstream_b_ask_skip of this
// tool_use_id and target), that same record must still be valid, or the reset is refused (fail-closed).

const { findValidBRecord } = require("../../workflow-state/upstream-b/valid");

// upstreamBStamp(sid, events, fromStep, toolUseId) -> {refused: true} or {seq} (seq undefined: no record).
function upstreamBStamp(sid, events, fromStep, toolUseId) {
  const rec = findValidBRecord(sid, events, fromStep);
  const skip = toolUseId ? (events || []).find((e) => e && e.kind === "upstream_b_ask_skip"
    && e.tool_use_id === toolUseId && e.target === fromStep) : null;
  if (skip && (!rec || rec.seq !== skip.upstream_b_seq)) return { refused: true };
  return { seq: rec ? rec.seq : undefined };
}

module.exports = { upstreamBStamp };
