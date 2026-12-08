"use strict";
// hooks/workflow-state/reentry/reenters.js — which steps a reset (or a withReentry batch) takes back
// as a reentry, and the review cycle of a step (#3038). One rule for the reset handler, limitSteps and
// withReentry: a step reenters when it was complete, or when its review record holds a row of its
// current reentry inside the round range (#3249: from the last cycle_boundary) — a pending step whose
// review already ran must start the next review at round 1.

const path = require("path");
const { STEP_OF_FORMAT } = require("./format-step");
const { REVIEW_CYCLE_ORIGINS } = require("./constants");

const STORE = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop", "review-rounds-store.js");
const ROUNDS = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop", "review-rounds.js");

const formatsOf = (step) => Object.keys(STEP_OF_FORMAT).filter((f) => STEP_OF_FORMAT[f] === step);

// One pass over the stream per events array (PM condition 8: never a scan per step or format).
// Per step: the step_reentry seqs and the count of REVIEW_CYCLE_ORIGINS clears of the step.
// The cache is keyed on the array and checked against its length, so an appended array is re-indexed.
const INDEX_CACHE = new WeakMap();
function indexOf(events) {
  const list = Array.isArray(events) ? events : [];
  const hit = INDEX_CACHE.get(list);
  if (hit && hit.length === list.length) return hit;
  let lastBoundary = null;
  let boundaries = 0;
  const per = new Map();
  const slot = (step) => {
    if (!per.has(step)) per.set(step, { cycleClears: 0, reentrySeqs: [] });
    return per.get(step);
  };
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    if (e.kind === "cycle_boundary") { lastBoundary = e; boundaries += 1; continue; }
    if (e.kind === "step_reentry" && typeof e.step === "string") slot(e.step).reentrySeqs.push(e.seq);
    else if (e.kind === "step_annotations_cleared" && typeof e.step === "string" && REVIEW_CYCLE_ORIGINS.includes(e.origin)) {
      slot(e.step).cycleClears += 1;
    }
  }
  const idx = { length: list.length, lastBoundary, boundaries, per };
  INDEX_CACHE.set(list, idx);
  return idx;
}

// The round range: from the last cycle_boundary (as roundWindow), or the stream head.
function windowOf(idx, createdAt) {
  const open = idx.lastBoundary;
  if (!open) return { openSeq: 0, openAt: createdAt || null };
  return { openSeq: Number.isInteger(open.seq) ? open.seq : 0, openAt: open.at || null };
}

function hasRowInWindow(sid, idx, view, step, formats) {
  const store = require(STORE);
  const { roundsInReentry } = require(ROUNDS);
  const { openAt } = windowOf(idx, view && view.created_at);
  const s = idx.per.get(step);
  const reentry = s ? s.reentrySeqs.length : 0;
  for (const format of formats) {
    let rows;
    try {
      rows = store.readRows(sid, format, { strict: true }).parsed;
    } catch (e) {
      // The store owns the record's file name; only its files() names it (feature-2938 t4-10).
      let where = `${format} review record`;
      try { where = store.files(sid, format).record; } catch { /* keep the format-only label */ }
      throw new Error(`review record unreadable (${where}): ${e && e.message}`, { cause: e });
    }
    if (roundsInReentry(rows, reentry, openAt).length > 0) return true;
  }
  return false;
}

// reentersOnReset(sid, events, view, step) -> bool. A complete step reenters without reading the
// record; a step without a review format never reads it; a pending step with one reads it strictly
// (any failure but ENOENT throws, naming the record) — never a silent fall back to complete-only.
function reentersOnReset(sid, events, view, step) {
  if (!sid) throw new Error("reentersOnReset: sid is required");
  const status = (((view && view.steps) || {})[step] || {}).status;
  if (status === "complete") return true;
  // A skipped step stays skipped across a reset (S1-5); it never starts a review, so it is no reentry.
  if (status === "skipped") return false;
  const formats = formatsOf(step);
  if (formats.length === 0) return false;
  return hasRowInWindow(sid, indexOf(events), view, step, formats);
}

// stepsReenteringFrom(sid, events, view, fromIndex) -> the steps from fromIndex on that reenter.
function stepsReenteringFrom(sid, events, view, fromIndex) {
  const { VALID_STEPS } = require("../state-io/core");
  return VALID_STEPS.slice(fromIndex).filter((s) => reentersOnReset(sid, events, view, s));
}

// reviewCycleOf(events, step) -> 1 + every step_reentry of step + every cycle_boundary + every
// REVIEW_CYCLE_ORIGINS clear of step, over the whole stream. Every term only grows, so the cycle never
// repeats an older value.
function reviewCycleOf(events, step) {
  const idx = indexOf(events);
  const s = idx.per.get(step);
  return 1 + (s ? s.reentrySeqs.length + s.cycleClears : 0) + idx.boundaries;
}

module.exports = { reentersOnReset, stepsReenteringFrom, reviewCycleOf };
