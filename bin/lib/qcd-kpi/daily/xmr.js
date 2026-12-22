"use strict";
// XmR (individuals and moving range) over one daily series of the store (#3328 S10). The judged day d uses the
// measured points of the WINDOW calendar days before d; fewer than WINDOW of them, or d itself not measured, is
// data-short. Limits are mean +/- 2.66 x the mean moving range; a breach is strictly outside them.

const { dayShift } = require("./day");

const WINDOW = 14;
const E2 = 2.66;

// limits(values) -> {mean, mrBar, ucl, lcl} of values in day order.
function limits(values) {
  const mean = values.reduce((a, v) => a + v, 0) / values.length;
  let mr = 0;
  for (let i = 1; i < values.length; i++) mr += Math.abs(values[i] - values[i - 1]);
  const mrBar = values.length > 1 ? mr / (values.length - 1) : 0;
  return { mean, mrBar, ucl: mean + E2 * mrBar, lcl: mean - E2 * mrBar };
}

const measured = (r) => r && r.status === "measured" && typeof r.value === "number" && Number.isFinite(r.value);

// xmr(rows, day, good) -> {short: true, kpi, sub, day} | {kpi, sub, day, value, ucl, lcl, direction, worse}.
// rows are store rows of one series; direction is "up" / "down" outside the limits, else null; worse when the
// direction is against good ("down" means lower is better).
function xmr(rows, day, good) {
  const byDay = new Map();
  for (const r of rows) if (r && typeof r.day === "string") byDay.set(r.day, r);
  const any = rows.find(Boolean) || {};
  const id = { kpi: any.kpi, sub: any.sub, day };
  const cur = byDay.get(day);
  const past = [];
  for (let n = WINDOW; n >= 1; n--) {
    const r = byDay.get(dayShift(day, -n));
    if (measured(r)) past.push(r.value);
  }
  if (!measured(cur) || past.length < WINDOW) return Object.assign({ short: true }, id);
  const l = limits(past);
  const direction = cur.value > l.ucl ? "up" : cur.value < l.lcl ? "down" : null;
  const worse = direction !== null && direction !== (good === "up" ? "up" : "down");
  return Object.assign(id, { value: cur.value, ucl: l.ucl, lcl: l.lcl, direction, worse });
}

module.exports = { WINDOW, limits, xmr };
