"use strict";
// The one judge for every QCD-KPI: a line (SOFT or HARD) breaks when any of its terms breaks (OR).
// The boundary is strict ("worse than"); equal never breaks. A term reads its `on` component, else value.
// A line whose activation is unmet is still judged but carries reference: true.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function worse(good, v, line) {
  return good === "up" ? v < line : v > line;
}

// The target line at now. Multiplying before dividing keeps whole-number lines exact.
function targetLine(t, now, baseline, adoptedAt) {
  if (t.shape === "deadline") return now.getTime() >= Date.parse(t.due) ? t.value : null;
  const start = t.start || { date: adoptedAt, value: baseline };
  const t0 = Date.parse(start.date);
  const t1 = Date.parse(t.due);
  if (!isNum(start.value) || !Number.isFinite(t0) || !(t1 > t0)) return null;
  const at = Math.min(Math.max(now.getTime(), t0), t1);
  return start.value + ((t.value - start.value) * (at - t0)) / (t1 - t0);
}

// termBreached -> {breached, reason?}
function termBreached(row, t, m, baseline, now, adoptedAt) {
  const name = t.on || "value";
  const v = name === "value" ? m.value : (m.components || {})[name];
  if (!isNum(v)) return { breached: false, reason: `${t.kind}: component ${name} missing` };
  if (t.kind === "abs") return { breached: worse(row.good, v, t.value) };
  if (t.kind === "ratio") {
    if (!isNum(baseline)) return { breached: false, reason: "ratio: no baseline" };
    const line = row.good === "up" ? baseline * (1 - t.tolerance) : baseline * (1 + t.tolerance);
    return { breached: worse(row.good, v, line) };
  }
  if (t.kind === "target") {
    const line = targetLine(t, now, baseline, adoptedAt);
    return { breached: line !== null && worse(row.good, v, line) };
  }
  return { breached: false, reason: `unknown term kind ${t.kind}` };
}

function judgeLine(row, which, m, baseline, now, opts) {
  const out = { breached: false, terms: [], reference: false, reasons: [] };
  for (const t of row[which] || []) {
    const r = termBreached(row, t, m, baseline, now, opts.adoptedAt);
    if (r.breached) out.terms.push(t.kind);
    if (r.reason) out.reasons.push(r.reason);
  }
  out.breached = out.terms.length > 0;
  const conds = row.activation && row.activation[which];
  if (Array.isArray(conds) && conds.length > 0) {
    const ev = opts.activation && opts.activation[which];
    out.reference = !(ev && ev.met === true);
    if (out.reference) out.reasons.push(`activation unmet: ${(ev && ev.reason) || "not evaluated"}`);
  }
  return out;
}

// judge(row, {value, components?}, baseline, now, {adoptedAt, activation?: {soft?, hard?: {met, reason}}})
function judge(row, measurement, baseline, now, opts) {
  const o = opts || {};
  const m = measurement || {};
  return { soft: judgeLine(row, "soft", m, baseline, now, o), hard: judgeLine(row, "hard", m, baseline, now, o) };
}

module.exports = { judge };
