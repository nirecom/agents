"use strict";
// Aggregates divergence runs (read.js) per layer and checks the #3071 C7 removal condition over the window:
// unrecorded=0 and a SUMMARY line in every run (all runs, fail-closed), and as the evidence (direction
// old-vs-decide runs only) at least MIN_RUNS runs, one COMPARED row in each of groups i-iv, and an oldest
// run at least <days>-1 days old. Layers by group: i / iii -> 2, ii -> 3, iv -> 4; a v1 row (no rowId)
// or an unknown row id -> "unknown".
const { DECIDE_ROWS } = require("../run-tests-baseline-decide");

const MIN_RUNS = 20;
const EVIDENCE_DIRECTION = "old-vs-decide";
const GROUPS = ["i", "ii", "iii", "iv"];
const LAYER_OF_GROUP = { i: "2", iii: "2", ii: "3", iv: "4" };
const LAYERS = ["2", "3", "4", "unknown"];
const GROUP_OF_ROW = new Map(DECIDE_ROWS.map((r) => [r.id, r.group]));

const kindOf = (result) => (result === "match" ? "match" : result.startsWith("recorded") ? "recorded" : "unrecorded");

function aggregate(runs) {
  const layers = Object.fromEntries(LAYERS.map((l) => [l, { match: 0, recorded: 0, unrecorded: 0 }]));
  const groups = Object.fromEntries(GROUPS.map((g) => [g, 0]));
  const evidence = { runs: 0, groups: Object.fromEntries(GROUPS.map((g) => [g, 0])), oldest: null };
  const reasons = new Map();
  const unrecorded = [];
  let summaries = 0;
  for (const run of runs) {
    if (run.summary) summaries += 1;
    const ev = run.direction === EVIDENCE_DIRECTION;
    if (ev) {
      evidence.runs += 1;
      if (evidence.oldest === null || run.epoch < evidence.oldest) evidence.oldest = run.epoch;
    }
    for (const c of run.compared) {
      const group = c.rowId ? GROUP_OF_ROW.get(c.rowId) : null;
      if (group && group in groups) {
        groups[group] += 1;
        if (ev) evidence.groups[group] += 1;
      }
      const kind = kindOf(c.result);
      layers[(group && LAYER_OF_GROUP[group]) || "unknown"][kind] += 1;
      if (kind === "unrecorded") unrecorded.push({ rel: c.rel, rowId: c.rowId || "-" });
    }
    for (const n of run.noComparison) reasons.set(n.reason, (reasons.get(n.reason) || 0) + 1);
  }
  return { runs: runs.length, summaries, layers, groups, evidence, reasons, unrecorded };
}

// check(agg, days, nowSec) -> the list of unmet conditions (empty = the old path may be removed).
function check(agg, days, nowSec) {
  const unmet = [];
  if (agg.unrecorded.length) unmet.push(`unrecorded=${agg.unrecorded.length} (want 0)`);
  if (agg.summaries !== agg.runs) unmet.push(`summary=${agg.summaries} (want ${agg.runs}: a log lacks its SUMMARY line)`);
  const ev = agg.evidence;
  if (ev.runs < MIN_RUNS) unmet.push(`${EVIDENCE_DIRECTION} runs=${ev.runs} (want >= ${MIN_RUNS})`);
  for (const g of GROUPS) if (!ev.groups[g]) unmet.push(`group ${g}: no ${EVIDENCE_DIRECTION} COMPARED row`);
  // The shadow deletes logs past 30 days (-mmin +43200), so the span asks for days-1 days, never days.
  const want = nowSec - (days - 1) * 86400;
  if (ev.oldest === null || ev.oldest > want) {
    unmet.push(`oldest ${EVIDENCE_DIRECTION} run=${ev.oldest === null ? "-" : ev.oldest} (want <= ${want}: ${days - 1}+ days of evidence)`);
  }
  return unmet;
}

function report(agg, days) {
  const lines = [`RUN runs=${agg.runs} summary=${agg.summaries} days=${days}`];
  for (const l of LAYERS) {
    const c = agg.layers[l];
    lines.push(`layer ${l}: match=${c.match} recorded=${c.recorded} unrecorded=${c.unrecorded}`);
  }
  lines.push(`groups: ${GROUPS.map((g) => `${g}=${agg.groups[g]}`).join(" ")}`);
  const ev = agg.evidence;
  lines.push(`evidence ${EVIDENCE_DIRECTION}: runs=${ev.runs} oldest=${ev.oldest === null ? "-" : ev.oldest} `
    + `groups: ${GROUPS.map((g) => `${g}=${ev.groups[g]}`).join(" ")}`);
  for (const [reason, n] of [...agg.reasons].sort()) lines.push(`no_comparison ${reason}=${n}`);
  for (const u of agg.unrecorded) lines.push(`unrecorded ${u.rowId} ${u.rel}`);
  return lines;
}

module.exports = { MIN_RUNS, aggregate, check, report };
