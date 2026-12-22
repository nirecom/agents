"use strict";
// QCD-KPI backfill (#3328 S9/S10): fills the daily store (./store.js) up to yesterday and then writes the XmR result of
// yesterday to qcd-kpi-spike.json. Range: from the store's oldest day (the repo start for an empty store), widened by
// --days N / --since D / --all; within it every unstored day and the last RECOMPUTE_DAYS days (N with --days) are
// fetched, contiguous days as one range. Days before a series' restorableFrom are stored `unrestorable` once and
// never fetched. A failed range is reported through deps.err and left for the next run; the run never rejects on it.

const ST = require("./store");
const { xmr } = require("./xmr");
const { localDay, dayShift, dayRange } = require("./day");
const { canonicalId } = require("../../../../hooks/lib/qcd-kpi/rename");
const { spikePath } = require("../../../../hooks/lib/qcd-kpi/spike");

const RECOMPUTE_DAYS = 16;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";

const label = (s) => (s.sub ? `${s.kpi}.${s.sub}` : s.kpi);
const isNote = (s) => s.kpi === "PR";
const firstLine = (e) => String((e && e.message) || e).split("\n")[0];

// repoStartDay(git) -> the local day of the oldest root commit (`git rev-list --max-parents=0 HEAD`).
function repoStartDay(git) {
  const shas = String(git(["rev-list", "--max-parents=0", "HEAD"])).split(/\s+/).filter(Boolean);
  const days = shas.map((sha) => localDay(String(git(["log", "-1", "--format=%cI", sha])).trim())).filter(Boolean);
  if (!days.length) throw new Error("git rev-list --max-parents=0 HEAD named no root commit");
  return days.sort()[0];
}

// runs(days) -> [[from, to], ...] of the contiguous stretches of a sorted day list.
function runs(days) {
  const out = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (last && dayShift(last[1], 1) === d) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

const same = (a, b) => a.status === b.status && JSON.stringify(a.value) === JSON.stringify(b.value);

// fillOne(s, ctx) -> the number of failed ranges of series s; appends its new and changed rows.
async function fillOne(s, ctx) {
  const stored = new Map(ctx.rows.filter((r) => r.kpi === s.kpi && (r.sub || null) === (s.sub || null)).map((r) => [r.day, r]));
  const restorable = await s.restorableFrom(ctx.now);
  const row = (day, value, status) => ({ kpi: s.kpi, sub: s.sub || null, day, value, status, tz: TZ, computed_at: ctx.computedAt });
  const lost = [];
  const want = [];
  for (const d of dayRange(ctx.start, ctx.yesterday)) {
    if (restorable && d < restorable) { if (!stored.has(d)) lost.push(row(d, null, "unrestorable")); continue; }
    if (!stored.has(d) || d >= ctx.recomputeFrom) want.push(d);
  }
  ST.append(lost);
  let failed = 0;
  for (const [from, to] of runs(want)) {
    let got;
    try {
      got = await s.fetch({ from, to });
    } catch (e) {
      failed += 1;
      ctx.err(`qcd-kpi backfill: ${label(s)} ${from}..${to} failed: ${firstLine(e)}`);
      continue;
    }
    const fresh = [];
    for (const p of Array.isArray(got) ? got : []) {
      if (!p || p.day < from || p.day > to) continue;
      const r = row(p.day, p.value === undefined ? null : p.value, p.value === null || p.value === undefined ? "missing" : "measured");
      const old = stored.get(p.day);
      if (!old || !same(old, r)) fresh.push(r);
    }
    ST.append(fresh);
  }
  return failed;
}

// spikeResult(series, rows, day, computedAt) -> the spike file body: the out-of-limit points of day and the count of
// data-short series.
function spikeResult(series, rows, day, computedAt) {
  const spikes = [];
  let short = 0;
  for (const s of series.filter((x) => !isNote(x))) {
    const r = xmr(rows.filter((x) => x.kpi === s.kpi && (x.sub || null) === (s.sub || null)), day, s.good);
    if (r.short) short += 1;
    else if (r.direction) spikes.push(Object.assign(r, { kpi: s.kpi, sub: s.sub || null }));
  }
  return { computed_at: computedAt, day, spikes, data_short: short };
}

// backfill(opts, deps) -> 0 | 1 (a range failed). opts {now, days, since, all, id}; deps {series, git, err}.
async function backfill(opts, deps) {
  const now = new Date(opts.now || Date.now());
  const computedAt = new Date().toISOString();
  const yesterday = dayShift(localDay(now), -1);
  const today = localDay(now);
  const repoStart = repoStartDay(deps.git);
  const rows = ST.read().rows;
  let start = rows.length ? rows.map((r) => r.day).sort()[0] : repoStart;
  if (opts.all) start = repoStart;
  if (Number.isFinite(opts.days)) start = [start, dayShift(today, -opts.days)].sort()[0];
  if (opts.since) start = [start, opts.since].sort()[0];
  if (start < repoStart && (opts.all || Number.isFinite(opts.days) || opts.since)) start = repoStart;
  const recomputeFrom = dayShift(today, -(Number.isFinite(opts.days) ? opts.days : RECOMPUTE_DAYS));
  const want = opts.id ? canonicalId(opts.id) : null;
  const ctx = { now, computedAt, yesterday, start, recomputeFrom, rows, err: deps.err };
  let failed = 0;
  for (const s of deps.series) {
    if (want && s.kpi !== want) continue;
    try {
      failed += await fillOne(s, ctx);
    } catch (e) {
      failed += 1;
      deps.err(`qcd-kpi backfill: ${label(s)} failed: ${firstLine(e)}`);
    }
  }
  ST.compactIfNeeded();
  ST.writeAtomic(spikePath(), `${JSON.stringify(spikeResult(deps.series, ST.read().rows, yesterday, computedAt))}\n`);
  return failed ? 1 : 0;
}

module.exports = { RECOMPUTE_DAYS, repoStartDay, backfill };
