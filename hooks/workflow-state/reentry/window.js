"use strict";
// hooks/workflow-state/reentry/window.js — the reentry count of a step and the round range (#3143, #3249).
// The count runs over the whole stream: no cycle boundary or session inherit restarts it. The round
// range (which review round rows belong to the current cycle) opens at the last cycle_boundary.

// roundWindow(events, createdAt) -> {openSeq, openAt}: the last cycle_boundary; with none, the stream head.
function roundWindow(events, createdAt) {
  let open = null;
  for (const e of events || []) {
    if (e && typeof e === "object" && e.kind === "cycle_boundary") open = e;
  }
  if (!open) return { openSeq: 0, openAt: createdAt || null };
  return { openSeq: Number.isInteger(open.seq) ? open.seq : 0, openAt: open.at || null };
}

// reentriesOf(events, step) -> every step_reentry event of step in the stream.
function reentriesOf(events, step) {
  return (events || []).filter((e) => e && e.kind === "step_reentry" && e.step === step);
}

module.exports = { roundWindow, reentriesOf };
