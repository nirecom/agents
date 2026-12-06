"use strict";
// hooks/workflow-state/reentry/window.js — where the reentry count of a step restarts (#3143).

const { WINDOW_ORIGINS } = require("./constants");

const opensWindow = (e, step) => e.kind === "cycle_boundary"
  || (e.kind === "step_annotations_cleared" && e.step === step && WINDOW_ORIGINS.includes(e.origin));

// reentryWindow(events, step, createdAt) -> {openSeq, openAt}: the last cycle boundary or
// WINDOW_ORIGINS clear of step; with none, the window is the whole stream.
function reentryWindow(events, step, createdAt) {
  let open = null;
  for (const e of events || []) {
    if (e && typeof e === "object" && opensWindow(e, step)) open = e;
  }
  if (!open) return { openSeq: 0, openAt: createdAt || null };
  return { openSeq: Number.isInteger(open.seq) ? open.seq : 0, openAt: open.at || null };
}

// reentriesOf(events, step) -> the step_reentry events of step inside its window.
function reentriesOf(events, step) {
  const { openSeq } = reentryWindow(events, step);
  return (events || []).filter((e) => e && e.kind === "step_reentry" && e.step === step && e.seq > openSeq);
}

module.exports = { opensWindow, reentryWindow, reentriesOf };
