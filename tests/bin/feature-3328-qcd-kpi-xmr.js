"use strict";
// Tests: bin/lib/qcd-kpi/daily/xmr.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3328, xmr, daily-series, boundary
// #3328 S10: XmR over one daily series. The judged day d uses the measured points of the 14 calendar days before d;
// fewer than 14, or d itself not measured, is data-short. Limits: mean +/- 2.66 x the mean of the 13 moving ranges;
// a breach is strict. Assumed API: limits(values[]) -> {mean, mrBar, ucl, lcl}; xmr(rows, day, good) ->
// {short: true, kpi, sub, day} | {kpi, sub, day, value, ucl, lcl, direction: "up"|"down"|null, worse: boolean}.
// rows are store rows {kpi, sub, day: "YYYY-MM-DD", value, status}; direction is null inside the limits.
// TL3 gap: none — a pure function over fixture rows.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("./feature-3228-qcd-kpi/fixture");

const X = F.load("bin/lib/qcd-kpi/daily/xmr.js");
const D = "2026-12-21";
// dayBefore(n): the calendar day n days before 2026-12-21.
const dayBefore = (n) => new Date(Date.UTC(2026, 11, 21 - n)).toISOString().slice(0, 10);
const pt = (day, value, status = "measured") => ({ kpi: "D-OIS", sub: "in", day, value, status });
// The 2026-12-21 example of the issue: a mean near 1.7 issues a day, an upper limit near 4.8, then 10 on 12-21.
const BASE = [1, 2, 1, 3, 2, 1, 2, 1, 2, 3, 1, 2, 1, 2];
// series(values, today): values on the 14 days before D, oldest first, then today on D.
const series = (values, today) => [...values.map((v, i) => pt(dayBefore(values.length - i), v)), ...(today === undefined ? [] : [pt(D, today)])];
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-3, `${msg}: ${a} vs ${b}`);

caseBegin("xmr-limits", "bin/lib/qcd-kpi/daily/xmr.js");
test("3328 S10: limits are mean +/- 2.66 x the mean moving range of 13 adjacent differences", () => {
  const l = X.limits(BASE);
  close(l.mean, 24 / 14, "mean");
  close(l.mrBar, 15 / 13, "mrBar");
  close(l.ucl, 24 / 14 + 2.66 * (15 / 13), "ucl");
  close(l.lcl, 24 / 14 - 2.66 * (15 / 13), "lcl");
});
test("3328 S10: the issue example — the upper limit is about 4.8 and the 10 issues of 2026-12-21 are an upward, worse spike", () => {
  const r = X.xmr(series(BASE, 10), D, "down");
  assert.ok(!r.short, JSON.stringify(r));
  assert.deepStrictEqual([r.kpi, r.sub, r.day, r.value, r.direction, r.worse], ["D-OIS", "in", D, 10, "up", true]);
  assert.strictEqual(Math.round(r.ucl * 10) / 10, 4.8);
});
test("3328 S10: a point inside the limits has direction null and is not worse", () => {
  const r = X.xmr(series(BASE, 3), D, "down");
  assert.deepStrictEqual([r.short, r.direction, r.worse], [undefined, null, false]);
});
caseEnd();

caseBegin("xmr-strict-and-direction", "bin/lib/qcd-kpi/daily/xmr.js");
test("3328 S10 boundary: a value equal to the UCL is not a breach; just above it is", () => {
  const ucl = X.limits(BASE).ucl;
  assert.strictEqual(X.xmr(series(BASE, ucl), D, "down").direction, null);
  assert.strictEqual(X.xmr(series(BASE, ucl + 1e-9), D, "down").direction, "up");
});
const HIGH = [10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11];
test("3328 S10 boundary: a value equal to the LCL is not a breach; just below it is", () => {
  const lcl = X.limits(HIGH).lcl;
  assert.strictEqual(X.xmr(series(HIGH, lcl), D, "down").direction, null);
  assert.strictEqual(X.xmr(series(HIGH, lcl - 1e-9), D, "down").direction, "down");
});
test("3328 S10: worse follows the series' good direction", () => {
  assert.deepStrictEqual([X.xmr(series(BASE, 10), D, "up").direction, X.xmr(series(BASE, 10), D, "up").worse], ["up", false]);
  assert.deepStrictEqual([X.xmr(series(HIGH, 5), D, "down").direction, X.xmr(series(HIGH, 5), D, "down").worse], ["down", false]);
  assert.strictEqual(X.xmr(series(HIGH, 5), D, "up").worse, true);
});
test("3328 S10: fourteen zero days make both limits 0, so one count is an upward breach (accepted in the plan)", () => {
  const r = X.xmr(series(Array(14).fill(0), 1), D, "down");
  assert.deepStrictEqual([r.ucl, r.lcl, r.direction, r.worse], [0, 0, "up", true]);
});
caseEnd();

caseBegin("xmr-data-short", "bin/lib/qcd-kpi/daily/xmr.js");
test("3328 S10 boundary: 13 measured points are data-short; 14 are not", () => {
  assert.strictEqual(X.xmr(series(BASE.slice(1), 10), D, "down").short, true);
  assert.notStrictEqual(X.xmr(series(BASE, 10), D, "down").short, true);
});
test("3328 S10: a missing or unrestorable day inside the 14 does not count; the window does not reach further back", () => {
  const rows = series(BASE, 10);
  rows[5] = Object.assign({}, rows[5], { status: "missing", value: null });
  assert.strictEqual(X.xmr([pt(dayBefore(15), 1), ...rows], D, "down").short, true);
  rows[5] = Object.assign({}, rows[5], { status: "unrestorable" });
  assert.strictEqual(X.xmr(rows, D, "down").short, true);
});
test("3328 S10: the judged day not measured (absent or missing) is data-short", () => {
  assert.strictEqual(X.xmr(series(BASE), D, "down").short, true);
  assert.strictEqual(X.xmr([...series(BASE), pt(D, null, "missing")], D, "down").short, true);
});
test("3328 S10: points older than the 14 days and after d never move the limits", () => {
  const extra = [pt(dayBefore(15), 1000), pt(dayBefore(30), -500), pt("2026-12-22", 999)];
  const a = X.xmr(series(BASE, 10), D, "down");
  const b = X.xmr([...extra, ...series(BASE, 10)], D, "down");
  assert.deepStrictEqual([b.ucl, b.lcl], [a.ucl, a.lcl]);
});
test("3328 S10: rows given out of order give the same result", () => {
  const rows = series(BASE, 10);
  assert.deepStrictEqual(X.xmr(rows.slice().reverse(), D, "down"), X.xmr(rows, D, "down"));
});
caseEnd();
