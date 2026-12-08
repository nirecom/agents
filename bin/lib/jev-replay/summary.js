"use strict";
// bin/lib/jev-replay/summary.js — `rubric --summary` (#2985 D5 / D8): one stage's figures from
// the label file and the output JSONL, without calling Jev or claude. The final judgment of a
// run is the --rubric-root gate's adopted Jev values plus the LLM's values for the delegated
// keys; across runs a skip-wrong input counts as skipped when any run skips (safe side), a
// skip-right input by majority (intent "how the final replay verdict is formed").
// `complexity --summary` (#2720 D4) lives here too: summarizeComplexity.

const { readRows } = require("./results");
const { COMPLEXITY_LABELS, labelIndex } = require("./labels");
const { CANDIDATES, thresholdMetrics, chooseThreshold } = require("./metrics");
const { rubricParts, readLabels, selectInputs, VARIANT } = require("./rubric-mode");
const { INPUT_POINTS } = require("./complexity-mode");

const AGREEMENT_KEY = "sd_no_open_decision";
const fmtT = (t) => t.toFixed(2);
const fmtRate = (x) => (x === null ? "-" : x.toFixed(4));

// Does one run skip at {true: t, false: f}? A short circuit or any key not true means run.
function runSkips(row, applyGate, t, f, shortCircuit) {
  const items = Object.fromEntries(Object.entries(row.p).map(([k, v]) => [k, { p: v }]));
  const g = applyGate(items, { confidence_threshold_by_answer: { true: t, false: f }, short_circuit_answer: shortCircuit });
  if (g.short_circuited) return false;
  const llm = row.llm && row.llm.values ? row.llm.values : {};
  return Object.keys(items).every((k) => (Object.prototype.hasOwnProperty.call(g.adopted, k) ? g.adopted[k] === true : llm[k] === true));
}

function inputSkips(group, applyGate, t, f, sc) {
  const skips = group.rows.filter((r) => runSkips(r, applyGate, t, f, sc)).length;
  return group.label === "skip-wrong" ? skips > 0 : skips * 2 > group.rows.length;
}

// The decidable inputs of the stage: {sha: {label, rows}} in first-row order.
function groupsOf(rows, labels, stage) {
  const idx = labelIndex(labels);
  const groups = new Map();
  for (const r of rows) {
    if (r.mode !== "rubric" || r.variant !== VARIANT || r.stage !== stage) continue;
    const l = idx.get(r.ticket, stage);
    if (!l || l.label === "undecidable") continue;
    if (!groups.has(r.input_sha256)) groups.set(r.input_sha256, { label: l.label, rows: [] });
    groups.get(r.input_sha256).rows.push(r);
  }
  return [...groups.values()];
}

// Per key, the inputs whose LLM answers (status ok) are not all the same.
function splitCounts(groups, keys) {
  const out = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const g of groups) {
    const ok = g.rows.filter((r) => r.llm && r.llm.status === "ok" && r.llm.values);
    for (const k of keys) if (new Set(ok.map((r) => r.llm.values[k] === true)).size > 1) out[k]++;
  }
  return out;
}

function llmStatusCounts(groups) {
  const out = {};
  for (const g of groups) for (const r of g.rows) {
    const s = r.llm ? r.llm.status : "not-asked";
    out[s] = (out[s] || 0) + 1;
  }
  return out;
}

// Jev's direction (p >= 0.5) against the LLM's value, over the runs the LLM answered.
function jevLlmAgreement(groups, key) {
  let n = 0;
  let same = 0;
  for (const g of groups) for (const r of g.rows) {
    const p = r.p[key];
    if (!(r.llm && r.llm.status === "ok" && r.llm.values) || typeof p !== "number") continue;
    n++;
    if ((p >= 0.5) === (r.llm.values[key] === true)) same++;
  }
  return { n, rate: n ? same / n : null };
}

function summarize(opts, out) {
  const parts = rubricParts(opts.rubricRoot);
  const labels = readLabels(opts.labels);
  const { counts } = selectInputs(opts, labels.rows, { rebuild: false });
  const groups = groupsOf(readRows(opts.out), labels.rows, opts.stage);
  const keys = parts.adapter.keys(parts.entry);
  const thr = parts.entry.confidence_threshold_by_answer;
  const sc = parts.entry.short_circuit_answer;
  const ag = parts.applyGate;
  const wrongAt = (t) => groups.filter((g) => g.label === "skip-wrong" && inputSkips(g, ag, t, thr.false, sc)).length;
  out.kv("labels_sha256", labels.sha256);
  out.kv("stage", opts.stage);
  out.kv("labelled", counts.labelled);
  out.kv("undecidable", counts.undecidable);
  out.kv("inputs", groups.length);
  out.kv("runs", groups.reduce((a, g) => a + g.rows.length, 0));
  for (const k of ["sha256_mismatch", "missing", "no_record", "rebuild_pending"]) out.kv(k, counts[k]);
  out.kv("delegated_inputs", groups.filter((g) => g.rows.some((r) => r.llm !== null)).length);
  for (const [k, v] of Object.entries(splitCounts(groups, keys))) out.kv(`split_${k}`, v);
  for (const [s, v] of Object.entries(llmStatusCounts(groups))) out.kv(`llm_status_${s}`, v);
  const agr = jevLlmAgreement(groups, AGREEMENT_KEY);
  out.kv(`${AGREEMENT_KEY}_jev_llm_n`, agr.n);
  out.kv(`${AGREEMENT_KEY}_jev_llm_agreement`, fmtRate(agr.rate));
  const right = groups.filter((g) => g.label === "skip-right");
  const rightSkipped = right.filter((g) => inputSkips(g, ag, thr.true, thr.false, sc)).length;
  out.kv("current_threshold", fmtT(thr.true));
  out.kv("skip_right_n", right.length);
  out.kv("skip_right_skipped", rightSkipped);
  out.kv("skip_right_skip_rate", fmtRate(right.length ? rightSkipped / right.length : null));
  out.kv("skip_wrong_n", groups.length - right.length);
  out.kv("skip_wrong_skipped", wrongAt(thr.true));
  // D8: Jev's single p per input (the first run's line; every run carries the same p).
  const metricRows = groups.map((g) => ({ label: g.label, p: g.rows[0].p }));
  for (const t of CANDIDATES) {
    const m = thresholdMetrics(metricRows, t);
    for (const k of keys) {
      out.kv(`t${fmtT(t)}_${k}_n`, m[k] ? m[k].n : 0);
      out.kv(`t${fmtT(t)}_${k}_agreement`, fmtRate(m[k] ? m[k].agreement : null));
    }
    out.kv(`t${fmtT(t)}_wrong_skip`, wrongAt(t));
  }
  const chosen = chooseThreshold(metricRows, wrongAt);
  out.kv("chosen_threshold", chosen === null ? "none" : fmtT(chosen));
  return 0;
}

// `complexity --summary` (#2720 D4): S2 figures per run and per input from the output JSONL.
const P_BUCKETS = Object.freeze([["00_30", 0, 0.3], ["30_50", 0.3, 0.5], ["50_70", 0.5, 0.7], ["70_100", 0.7, Infinity]]);
const ADOPTERS = Object.freeze({ jev: "jev", llm: "llm", short_circuit_llm: "short-circuit-llm" });

function summarizeComplexity(opts, out) {
  const labels = readLabels(opts.labels, COMPLEXITY_LABELS);
  const { counts } = selectInputs(opts, labels.rows, { rebuild: false, points: INPUT_POINTS });
  const idx = labelIndex(labels.rows);
  const groups = new Map();
  for (const r of readRows(opts.out)) {
    if (r.mode !== "complexity" || r.stage !== opts.stage) continue;
    const l = idx.get(r.ticket, opts.stage);
    if (!l || l.label === "undecidable") continue;
    if (!groups.has(r.input_sha256)) groups.set(r.input_sha256, { label: l.label, rows: [] });
    groups.get(r.input_sha256).rows.push(r);
  }
  const gs = [...groups.values()];
  const runs = gs.flatMap((g) => g.rows);
  const needed = gs.filter((g) => g.label === "s2-needed");
  const missed = needed.filter((g) => g.rows.some((r) => r.s2 !== true));
  out.kv("labels_sha256", labels.sha256);
  out.kv("stage", opts.stage);
  out.kv("labelled", counts.labelled);
  out.kv("undecidable", counts.undecidable);
  for (const k of ["sha256_mismatch", "missing", "rebuild_pending"]) out.kv(k, counts[k]);
  out.kv("inputs", gs.length);
  out.kv("runs", runs.length);
  out.kv("s2_needed_replayed", needed.length);
  out.kv("misses", missed.length);
  out.kv("misses_unresolved", missed.filter((g) => g.rows.some((r) => r.s2 !== true && r.unresolved === true)).length);
  out.kv("s0", runs.filter((r) => r.s0 === true).length);
  out.kv("s2_rate", fmtRate(runs.length ? runs.filter((r) => r.s2 === true).length / runs.length : null));
  out.kv("not_needed_undecidable", gs.filter((g) => g.label === "s2-not-needed" && g.rows.some((r) => r.s0 === true)).length);
  for (const [k, v] of Object.entries(ADOPTERS)) out.kv(`adopted_${k}`, runs.filter((r) => r.adopted_by === v).length);
  for (const [name, lo, hi] of P_BUCKETS) {
    out.kv(`p_bucket_${name}`, runs.filter((r) => typeof r.jev_p_s2 === "number" && r.jev_p_s2 >= lo && r.jev_p_s2 < hi).length);
  }
  return 0;
}

module.exports = { runSkips, inputSkips, groupsOf, splitCounts, jevLlmAgreement, summarize, summarizeComplexity };
