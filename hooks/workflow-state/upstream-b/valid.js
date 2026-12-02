"use strict";
// hooks/workflow-state/upstream-b/valid.js — the B record a RESET_FROM_<target> may stand on (#3170 S5-1,
// user decision 2026-11-30). A run R is the upstream_b_choice records of one format and one review_run
// {cycle, reentry, round}. R counts only when (1) it is the latest run of its format (its cycle is the
// current review cycle and no review-rounds row of the format is later) and (4) no reset event's
// upstream_b_seq names any record of R. Its earliest return step E (VALID_STEPS order) must equal the
// target exactly; the latest record of R returning to the target is the answer. Any read doubt: no record.

const fs = require("fs");
const path = require("path");

const STORE = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop", "review-rounds-store.js");

const runKey = (e) => `${e.format}|${e.review_run.cycle}|${e.review_run.reentry}|${e.review_run.round}`;
const later = (a, b) => a.reentry > b.reentry || (a.reentry === b.reentry && a.round > b.round);

// currentCycle(dir, format) -> the review cycle (1 when the file is absent), or null when unreadable.
function currentCycle(dir, format) {
  let text;
  try { text = fs.readFileSync(path.join(dir, `${format}-review-cycle.txt`), "utf8"); } catch (e) {
    return e && e.code === "ENOENT" ? 1 : null;
  }
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

// isLatestRun(sid, format, run) — condition (1) of the run.
function isLatestRun(sid, format, run) {
  try {
    const store = require(STORE);
    if (currentCycle(store.files(sid, format).dir, format) !== run.cycle) return false;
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
    if (!isLatestRun(sid, recs[0].format, recs[0].review_run)) continue;
    const hit = recs.filter((r) => r.return_step === target).reduce((a, r) => (!a || r.seq > a.seq ? r : a), null);
    if (hit && (!best || hit.seq > best.seq)) best = hit;
  }
  return best;
}

module.exports = { findValidBRecord, currentCycle, isLatestRun };
