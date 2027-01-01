"use strict";
// QCD-KPI cadence rules (#3228 S3), pure: isDue tells whether a period has passed since the last measurement
// (hooks/lib/cron-jobs/schedule.js decides the slots with it), isStale marks a KPI whose last measurement is far
// past its cadence (the hook-side QCD-KPI block shows it as unmeasured).
// Weekly runs are not exactly 7 days apart, so "due" leaves slack below the period; "stale" waits for missed
// periods so one skipped run does not raise it.

const H = 3600 * 1000;
const WEEKLY_DUE_MS = 156 * H;
const STALE_MS = { "every-slot": 48 * H, daily: 48 * H, weekly: 14 * 24 * H };

const toMs = (v) => (v instanceof Date ? v.getTime() : Date.parse(String(v)));

function lastMs(lastMeasuredAt) {
  if (lastMeasuredAt === null || lastMeasuredAt === undefined) return null;
  const t = toMs(lastMeasuredAt);
  return Number.isFinite(t) ? t : null;
}

// isDue(cadence, lastMeasuredAt|null, now) -> true when no earlier measurement or the period has passed: 6.5 days
// for a weekly KPI, another local date for a daily one.
function isDue(cadence, lastMeasuredAt, now) {
  const last = lastMs(lastMeasuredAt);
  if (last === null) return true;
  if (cadence === "weekly") return toMs(now) - last >= WEEKLY_DUE_MS;
  return new Date(last).toDateString() !== new Date(toMs(now)).toDateString();
}

// isStale(cadence, lastMeasuredAt|null, now) -> true when never measured or the stale limit has passed.
function isStale(cadence, lastMeasuredAt, now) {
  const last = lastMs(lastMeasuredAt);
  const limit = Object.prototype.hasOwnProperty.call(STALE_MS, cadence) ? STALE_MS[cadence] : STALE_MS.daily;
  return last === null || toMs(now) - last > limit;
}

module.exports = { STALE_MS, isDue, isStale };
