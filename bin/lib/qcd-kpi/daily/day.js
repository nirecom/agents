"use strict";
// Calendar-day helpers of the daily series (#3328): a day is "YYYY-MM-DD" of the host's local calendar.

const pad = (n) => String(n).padStart(2, "0");

// localDay(t) -> the local calendar day of a Date, an ISO string or epoch ms; null when it is not a time.
function localDay(t) {
  const d = t instanceof Date ? t : new Date(t);
  if (!Number.isFinite(d.getTime())) return null;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// dayShift(day, n) -> the calendar day n days after day (calendar arithmetic, no timezone).
function dayShift(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// dayRange(from, to) -> every day from..to inclusive ([] when from > to).
function dayRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = dayShift(d, 1)) out.push(d);
  return out;
}

// dayStartMs(day) / dayEndMs(day) -> the local midnight that starts / ends that day, in epoch ms.
function dayStartMs(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}
const dayEndMs = (day) => dayStartMs(dayShift(day, 1));

const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayShift(s, 0) === s;

module.exports = { localDay, dayShift, dayRange, dayStartMs, dayEndMs, isDay };
