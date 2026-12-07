"use strict";
// bin/lib/jev-replay/metrics.js — the replay metrics (#2985). D8: per key, the labelled inputs
// whose Jev p is at or above t and the skip-right share among them, and the smallest candidate t
// meeting every condition. D9: per key, the noise width of repeated Jev calls, the shift the
// header lines cause, and the gate flips. Pure functions over in-memory rows.

const EPS = 1e-9;
const CANDIDATES = Object.freeze([0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9]);
const MIN_N = 30;
const MIN_AGREEMENT = 0.95;
const MAX_MEDIAN_SHIFT = 0.02;
const MAX_OVER_NOISE_RATE = 0.05;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// thresholdMetrics(rows [{label, p: {k: p|null}}], t) -> {k: {n, agreement}}; undecidable rows
// and a null p are left out, p == t counts, agreement is null when n is 0.
function thresholdMetrics(rows, t) {
  const keys = [];
  for (const r of rows) for (const k of Object.keys((r && r.p) || {})) if (!keys.includes(k)) keys.push(k);
  const out = {};
  for (const k of keys) {
    let n = 0;
    let right = 0;
    for (const r of rows) {
      if (r.label !== "skip-right" && r.label !== "skip-wrong") continue;
      const p = r.p ? r.p[k] : null;
      if (!isNum(p) || p < t - EPS) continue;
      n++;
      if (r.label === "skip-right") right++;
    }
    out[k] = { n, agreement: n === 0 ? null : right / n };
  }
  return out;
}

// The smallest candidate t where every key has n >= 30 and agreement >= 0.95 and
// wrongSkipCountAt(t) is 0; null when none does (the threshold stays).
function chooseThreshold(rows, wrongSkipCountAt) {
  for (const t of CANDIDATES) {
    const m = thresholdMetrics(rows, t);
    const keys = Object.keys(m);
    const metricsOk = keys.length > 0 && keys.every((k) => m[k].n >= MIN_N && m[k].agreement !== null && m[k].agreement >= MIN_AGREEMENT - EPS);
    const wrong = wrongSkipCountAt(t);
    if (metricsOk && wrong === 0) return t;
  }
  return null;
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

function median(xs) {
  const s = xs.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Nearest-rank percentile (q in (0, 1]).
function percentile(xs, q) {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length - EPS) - 1)];
}

// The gate's adoption of a mean p under {true, false|null}.
function adoption(p, thr) {
  if (p >= thr.true - EPS) return "true";
  if (thr.false !== null && thr.false !== undefined && 1 - p >= thr.false - EPS) return "false";
  return "delegated";
}

// The adoption boundaries strictly between two adoptions' sides that the move crosses.
function crossed(a, b, thr) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const out = [];
  const inside = (x) => lo < x + EPS && x < hi + EPS;
  if (inside(thr.true)) out.push(thr.true);
  if (thr.false !== null && thr.false !== undefined && inside(1 - thr.false)) out.push(1 - thr.false);
  return out;
}

// headerShift(rows [{id, key, without: [p], with: [p]}], thr {true, false|null}) ->
// {key: {n, noise, medianD, overNoise, overNoiseRate, flipped, boundary, pass}}.
function headerShift(rows, thr) {
  const byKey = new Map();
  for (const r of rows) {
    const w = (r.without || []).filter(isNum);
    const h = (r.with || []).filter(isNum);
    if (!w.length || !h.length) continue;
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key).push({ w, h });
  }
  const out = {};
  for (const [key, list] of byKey) {
    const noise = percentile(list.map((x) => Math.max(...x.w) - Math.min(...x.w)), 0.95);
    const ds = list.map((x) => mean(x.h) - mean(x.w));
    const medianD = median(ds);
    const overNoise = ds.filter((d) => Math.abs(d) > noise + EPS).length;
    let flipped = 0;
    let boundary = 0;
    for (const x of list) {
      const mw = mean(x.w);
      const mh = mean(x.h);
      if (adoption(mw, thr) === adoption(mh, thr)) continue;
      const near = crossed(mw, mh, thr).every((b) => Math.abs(mw - b) <= noise + EPS && Math.abs(mh - b) <= noise + EPS);
      if (near) boundary++;
      else flipped++;
    }
    const n = list.length;
    const overNoiseRate = overNoise / n;
    const pass = Math.abs(medianD) <= MAX_MEDIAN_SHIFT + EPS && overNoiseRate <= MAX_OVER_NOISE_RATE + EPS && flipped === 0;
    out[key] = { n, noise, medianD, overNoise, overNoiseRate, flipped, boundary, pass };
  }
  return out;
}

module.exports = { EPS, CANDIDATES, thresholdMetrics, chooseThreshold, headerShift, adoption, percentile, median, mean };
