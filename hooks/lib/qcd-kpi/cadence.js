"use strict";
// QCD-KPI cadence rules (#3228 S3), pure: isDue thins measurements (bin/qcd-kpi measure), isStale marks a
// KPI whose last measurement is far past its cadence (the hook-side QCD-KPI block shows it as unmeasured).
// A nightly run is not exactly 24 h apart, so "due" leaves slack below the period; "stale" waits for two
// missed periods so one skipped night does not raise it.

const H = 3600 * 1000;
const DUE_MS = { daily: 20 * H, weekly: 156 * H };
const STALE_MS = { daily: 48 * H, weekly: 14 * 24 * H };

function ageMs(lastMeasuredAt, now) {
  if (lastMeasuredAt === null || lastMeasuredAt === undefined) return null;
  const t = Date.parse(lastMeasuredAt instanceof Date ? lastMeasuredAt.toISOString() : String(lastMeasuredAt));
  if (!Number.isFinite(t)) return null;
  return (now instanceof Date ? now.getTime() : Date.parse(String(now))) - t;
}

function limit(table, cadence) {
  return Object.prototype.hasOwnProperty.call(table, cadence) ? table[cadence] : table.daily;
}

// isDue(cadence, lastMeasuredAt|null, now) -> true when no earlier measurement or the period has passed.
function isDue(cadence, lastMeasuredAt, now) {
  const age = ageMs(lastMeasuredAt, now);
  return age === null || age >= limit(DUE_MS, cadence);
}

// isStale(cadence, lastMeasuredAt|null, now) -> true when never measured or two periods have passed.
function isStale(cadence, lastMeasuredAt, now) {
  const age = ageMs(lastMeasuredAt, now);
  return age === null || age > limit(STALE_MS, cadence);
}

module.exports = { DUE_MS, STALE_MS, isDue, isStale };
