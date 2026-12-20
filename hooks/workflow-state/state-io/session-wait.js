"use strict";

// Fold of the session wait state (#3228): the last session_wait_set stands until a session_wait_clear or a
// step_status that is progress. Rules: docs/architecture/claude-code/session-wait.md.

const PROGRESS_STATUSES = ["complete", "skipped", "in_progress"];
const NO_PROGRESS_ORIGINS = ["reset-sentinel", "workflow-init-downstream-reset"];

function isProgress(e) {
  return PROGRESS_STATUSES.includes(e.status)
    && e.provenance !== "backfilled" && typeof e.provenance === "string"
    && !NO_PROGRESS_ORIGINS.includes(e.origin)
    && e.step !== "workflow_init";
}

// The fold's results, deep-frozen plain objects: guardProjection keeps them as they are, so readers compare them as data.
const FOLDED = new WeakSet();
const isFoldedWait = (v) => Boolean(v) && typeof v === "object" && FOLDED.has(v);

function sealed(wait) {
  wait.refs.forEach(Object.freeze);
  Object.freeze(wait.refs);
  FOLDED.add(Object.freeze(wait));
  return wait;
}

// foldSessionWait(events) -> {refs, by, set_seq} (deep-frozen) | null.
function foldSessionWait(events) {
  let wait = null;
  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || typeof e !== "object") continue;
    if (e.kind === "session_wait_set") {
      const refs = Array.isArray(e.refs) ? e.refs.map((r) => ({ repo: r && r.repo, number: r && r.number })) : [];
      wait = { refs, by: e.by, set_seq: Number.isInteger(e.seq) ? e.seq : i + 1 };
    } else if (e.kind === "session_wait_clear") {
      wait = null;
    } else if (wait && e.kind === "step_status" && isProgress(e)) {
      wait = null;
    }
  }
  return wait ? sealed(wait) : null;
}

module.exports = { foldSessionWait, isProgress, isFoldedWait };
