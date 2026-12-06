"use strict";
// hooks/workflow-state/upstream-b/valid.js — the B record a RESET_FROM_<target> may stand on (#3170 S5-1,
// user decision 2026-11-30). A run R is the upstream_b_choice records of one format and one review_run
// {cycle, reentry, round}. R counts only when (1) it is the latest run of its format (its cycle is the
// current review cycle and no review-rounds row of the format is later) and (4) no reset event's
// upstream_b_seq names any record of R. Its earliest return step E (VALID_STEPS order) must equal the
// target exactly; the latest record of R returning to the target is the answer. Any read doubt: no record.
// #3038: the current review cycle is derived from the events (reviewCycleOf of the format's step); the
// old <format>-review-cycle.txt is never read.

const path = require("path");

const STORE = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop", "review-rounds-store.js");

const runKey = (e) => `${e.format}|${e.review_run.cycle}|${e.review_run.reentry}|${e.review_run.round}`;
const later = (a, b) => a.reentry > b.reentry || (a.reentry === b.reentry && a.round > b.round);

// isLatestRun(sid, format, run, events) — condition (1) of the run, the cycle taken from events.
function isLatestRun(sid, format, run, events) {
  try {
    const { stepOfFormat } = require("../reentry/format-step");
    const { reviewCycleOf } = require("../reentry/reenters");
    if (!Array.isArray(events) || reviewCycleOf(events, stepOfFormat(format)) !== run.cycle) return false;
    const store = require(STORE);
    const { parsed, unreadable } = store.readRows(sid, format, { strict: true });
    if (unreadable > 0) return false;
    return !parsed.some((r) => r && r.format === format && Number.isInteger(r.reentry) && Number.isInteger(r.round) && later(r, run));
  } catch (_e) {
    return false;
  }
}

// findValidBRecord(sid, events, target) -> the upstream_b_choice record the reset to target stands on, or null.
function findValidBRecord(sid, events, target) {
  const { VALID_STEPS } = require("../state-io/core");
  const list = Array.isArray(events) ? events : [];
  const consumed = new Set(list.filter((e) => e && e.kind === "reset" && Number.isInteger(e.upstream_b_seq)).map((e) => e.upstream_b_seq));
  const runs = new Map();
  for (const e of list) {
    if (!e || e.kind !== "upstream_b_choice" || !e.review_run || !Number.isInteger(e.seq)) continue;
    const k = runKey(e);
    if (!runs.has(k)) runs.set(k, []);
    runs.get(k).push(e);
  }
  let best = null;
  for (const recs of runs.values()) {
    if (recs.some((r) => consumed.has(r.seq))) continue;
    const order = recs.map((r) => VALID_STEPS.indexOf(r.return_step));
    if (order.some((i) => i < 0)) continue;
    if (VALID_STEPS[Math.min(...order)] !== target) continue;
    if (!isLatestRun(sid, recs[0].format, recs[0].review_run, list)) continue;
    const hit = recs.filter((r) => r.return_step === target).reduce((a, r) => (!a || r.seq > a.seq ? r : a), null);
    if (hit && (!best || hit.seq > best.seq)) best = hit;
  }
  return best;
}

module.exports = { findValidBRecord, isLatestRun };
