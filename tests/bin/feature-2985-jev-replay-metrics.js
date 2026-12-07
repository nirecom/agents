"use strict";
// Tests: bin/lib/jev-replay/metrics.js
// Tags: TL2, bin, jev, jev-replay, replay, metrics, threshold, boundary-values, table-driven, scope:issue-specific, pwsh-not-required
// #2985 D8 / D9: the replay metrics. thresholdMetrics counts, per key, the labelled inputs whose
// Jev p is at or above t and the skip-right share among them; chooseThreshold takes the smallest
// candidate (0.6..0.9 step 0.05) meeting n >= 30, agreement >= 0.95 and zero wrong skips;
// headerShift reports the D9 noise width, the median shift and the gate flips per key.
// TL3 gap: none; pure functions over in-memory rows.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const METRICS = path.join(__dirname, "..", "..", "bin", "lib", "jev-replay", "metrics.js");
const metrics = () => require(METRICS);
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;
const assertNear = (got, want, what) => assert.ok(near(got, want), `${what}: ${got} ~ ${want}`);
const rows = (n, label, p) => Array.from({ length: n }, () => ({ label, p: Object.assign({}, p) }));

caseBegin("jev-replay-threshold-metrics", "bin/lib/jev-replay/metrics.js");
const SMALL = [
  { label: "skip-right", p: { a: 0.9, b: 0.5 } },
  { label: "skip-wrong", p: { a: 0.8, b: 0.95 } },
  { label: "undecidable", p: { a: 0.99, b: 0.99 } },
  { label: "skip-right", p: { a: 0.6, b: 0.6 } },
  { label: "skip-right", p: { a: null, b: 0.7 } },
];
const METRIC_ROWS = [
  // [t, a.n, a.agreement, b.n, b.agreement]
  [0.7, 2, 0.5, 2, 0.5],
  [0.6, 3, 2 / 3, 3, 2 / 3],
  [0.9, 1, 1, 1, 0],
  [0.96, 0, null, 0, null],
];
for (const [t, an, aa, bn, ba] of METRIC_ROWS) {
  test(`thresholdMetrics at t=${t}: undecidable and a null p are left out, p == t counts`, () => {
    const got = metrics().thresholdMetrics(SMALL, t);
    assert.deepStrictEqual(Object.keys(got).sort(), ["a", "b"]);
    assert.strictEqual(got.a.n, an, "a.n");
    assert.strictEqual(got.b.n, bn, "b.n");
    if (aa === null) assert.strictEqual(got.a.agreement, null, "no input: agreement null");
    else assertNear(got.a.agreement, aa, "a.agreement");
    if (ba === null) assert.strictEqual(got.b.agreement, null, "no input: agreement null");
    else assertNear(got.b.agreement, ba, "b.agreement");
  });
}
caseEnd();

caseBegin("jev-replay-choose-threshold", "bin/lib/jev-replay/metrics.js");
const CHOICES = [
  ["all three met from the lowest candidate", rows(40, "skip-right", { a: 0.8, b: 0.8 }), () => 0, 0.6],
  ["wrong skips until 0.75", rows(40, "skip-right", { a: 0.8, b: 0.8 }).concat(rows(1, "skip-wrong", { a: 0.7, b: 0.7 })),
    (t) => (t < 0.75 - 1e-9 ? 1 : 0), 0.75],
  ["agreement below 0.95 until the skip-wrong rows drop out",
    rows(35, "skip-right", { a: 0.9, b: 0.9 }).concat(rows(3, "skip-wrong", { a: 0.62, b: 0.62 })), () => 0, 0.65],
  ["n < 30 on every candidate", rows(29, "skip-right", { a: 0.95, b: 0.95 }), () => 0, null],
  ["one key short of n while the other is fine",
    rows(40, "skip-right", { a: 0.95, b: 0.95 }).map((r, i) => (i < 15 ? { label: r.label, p: { a: 0.95, b: 0.1 } } : r)), () => 0, null],
  ["agreement never reaches 0.95", rows(30, "skip-right", { a: 0.8, b: 0.8 }).concat(rows(2, "skip-wrong", { a: 0.8, b: 0.8 })), () => 0, null],
  ["a wrong skip on every candidate", rows(40, "skip-right", { a: 0.95, b: 0.95 }), () => 1, null],
  ["undecidable rows do not count toward n", rows(20, "skip-right", { a: 0.95, b: 0.95 }).concat(rows(20, "undecidable", { a: 0.95, b: 0.95 })), () => 0, null],
];
for (const [name, data, wrongAt, want] of CHOICES) {
  test(`chooseThreshold: ${name} -> ${want}`, () => {
    const got = metrics().chooseThreshold(data, wrongAt);
    if (want === null) assert.strictEqual(got, null);
    else assertNear(got, want, "chosen t");
  });
}
test("chooseThreshold asks wrongSkipCountAt only for candidates 0.6..0.9 step 0.05", () => {
  const seen = [];
  metrics().chooseThreshold(rows(40, "skip-right", { a: 0.95, b: 0.95 }), (t) => { seen.push(t); return 1; });
  const CANDIDATES = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];
  assert.ok(seen.length >= 1 && seen.every((t) => CANDIDATES.some((c) => near(t, c))), `asked: ${seen.join(",")}`);
  assert.ok(CANDIDATES.every((c) => seen.some((t) => near(t, c))), `every candidate tried when none passes: ${seen.join(",")}`);
});
caseEnd();

caseBegin("jev-replay-header-shift", "bin/lib/jev-replay/metrics.js");
// headerShift(rows, adoptionAt): rows [{id, key, without: [p x3], with: [p x3]}], adoptionAt the
// point's confidence_threshold_by_answer {true, false|null}; true if p >= true, false if
// false !== null and 1 - p >= false, else delegated. -> {<key>: {n, noise, medianD, overNoise,
// overNoiseRate, flipped, boundary, pass}}. noise = nearest-rank 95th percentile of the "without"
// ranges; a flip with both means within noise of the boundary it crosses counts as boundary.
const r3 = (id, key, w, h) => ({ id, key, without: w, with: h });
const SKIP_THR = { true: 0.9, false: 0.7 };
test("headerShift: noise, median d, over-noise rate, a boundary flip set apart", () => {
  const got = metrics().headerShift([
    r3("r1", "a", [0.5, 0.52, 0.48], [0.51, 0.51, 0.51]),
    r3("r2", "a", [0.2, 0.2, 0.2], [0.2, 0.2, 0.2]),
    r3("r3", "a", [0.88, 0.9, 0.89], [0.91, 0.91, 0.91]),
    r3("r4", "a", [0.7, 0.7, 0.7], [0.6, 0.6, 0.6]),
  ], SKIP_THR).a;
  assert.strictEqual(got.n, 4);
  assertNear(got.noise, 0.04, "noise (95th percentile of 0, 0, 0.02, 0.04)");
  assertNear(got.medianD, 0.005, "median of -0.1, 0, 0.01, 0.02");
  assert.strictEqual(got.overNoise, 1, "only r4 moves more than the noise");
  assertNear(got.overNoiseRate, 0.25, "overNoiseRate");
  assert.strictEqual(got.flipped, 0, "r3 flips delegated -> true but sits on the boundary");
  assert.strictEqual(got.boundary, 1, "r3 counted as boundary noise");
  assert.strictEqual(got.pass, false, "25% over the noise fails condition (2)");
});
test("headerShift: a flip away from the boundary counts as flipped and fails", () => {
  const got = metrics().headerShift([
    r3("x1", "a", [0.85, 0.85, 0.85], [0.95, 0.95, 0.95]),
    r3("x2", "a", [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]),
  ], SKIP_THR).a;
  assertNear(got.noise, 0, "noise");
  assert.strictEqual(got.flipped, 1);
  assert.strictEqual(got.boundary, 0);
  assert.strictEqual(got.pass, false);
});
test("headerShift: a null false threshold never adopts false (complexity-judge)", () => {
  const data = [r3("c1", "s2", [0.35, 0.35, 0.35], [0.25, 0.25, 0.25])];
  assert.strictEqual(metrics().headerShift(data, { true: 0.7, false: null }).s2.flipped, 0, "delegated both ways");
  assert.strictEqual(metrics().headerShift(data, { true: 0.7, false: 0.7 }).s2.flipped, 1, "a numeric false side flips");
});
// Each D9 condition failing alone. SKIP_THR delegates 0.3 < mean p < 0.9.
const flat = (n, id, w, h) => Array.from({ length: n }, (_, i) => r3(`${id}${i}`, "a", w, h));
const STEADY = [0.5, 0.51, 0.52]; // range 0.02, mean 0.51, in the delegated band
test("headerShift: condition (1) alone — median d 0.03 within a 0.2 noise, no flip -> fail", () => {
  const got = metrics().headerShift([
    r3("m1", "a", [0.4, 0.5, 0.6], [0.43, 0.53, 0.63]),
    r3("m2", "a", [0.35, 0.45, 0.55], [0.38, 0.48, 0.58]),
    r3("m3", "a", [0.45, 0.55, 0.65], [0.48, 0.58, 0.68]),
  ], SKIP_THR).a;
  assertNear(got.noise, 0.2, "noise");
  assertNear(got.medianD, 0.03, "medianD");
  assert.deepStrictEqual([got.overNoise, got.flipped, got.boundary], [0, 0, 0]);
  assert.strictEqual(got.pass, false, "|median d| > 0.02 fails by itself");
});
test("headerShift: condition (2) at exactly 5% passes, above 5% fails", () => {
  const one = metrics().headerShift(flat(19, "s", STEADY, STEADY).concat([r3("o1", "a", STEADY, [0.6, 0.6, 0.6])]), SKIP_THR).a;
  assert.deepStrictEqual([one.n, one.overNoise, one.flipped], [20, 1, 0]);
  assertNear(one.overNoiseRate, 0.05, "1 of 20");
  assert.strictEqual(one.pass, true, "5% is within the limit");
  const two = metrics().headerShift(flat(18, "s", STEADY, STEADY).concat(flat(2, "o", STEADY, [0.6, 0.6, 0.6])), SKIP_THR).a;
  assertNear(two.overNoiseRate, 0.1, "2 of 20");
  assert.deepStrictEqual([two.flipped, two.pass], [0, false]);
});
test("headerShift: condition (3) alone — 1 of 20 flips away from the boundary -> fail", () => {
  const got = metrics().headerShift(flat(19, "s", STEADY, STEADY).concat([r3("f1", "a", [0.8, 0.81, 0.82], [0.95, 0.95, 0.95])]), SKIP_THR).a;
  assertNear(got.noise, 0.02, "noise");
  assertNear(got.medianD, 0, "medianD");
  assertNear(got.overNoiseRate, 0.05, "condition (2) still holds at 5%");
  assert.deepStrictEqual([got.flipped, got.boundary, got.pass], [1, 0, false]);
});
test("headerShift: only a boundary-noise flip -> pass, reported as boundary", () => {
  const got = metrics().headerShift([
    r3("b0", "a", [0.5, 0.52, 0.54], [0.5, 0.52, 0.54]),
    r3("b1", "a", [0.5, 0.52, 0.54], [0.5, 0.52, 0.54]),
    r3("b2", "a", [0.5, 0.52, 0.54], [0.5, 0.52, 0.54]),
    r3("b3", "a", [0.87, 0.89, 0.91], [0.9, 0.91, 0.92]),
  ], SKIP_THR).a;
  assertNear(got.noise, 0.04, "noise");
  assert.deepStrictEqual([got.overNoise, got.flipped, got.boundary, got.pass], [0, 0, 1, true]);
});
test("headerShift: no shift passes, per key", () => {
  const got = metrics().headerShift([
    r3("p1", "a", [0.5, 0.51, 0.5], [0.5, 0.51, 0.5]),
    r3("p2", "a", [0.95, 0.95, 0.94], [0.95, 0.95, 0.94]),
    r3("p3", "b", [0.1, 0.12, 0.1], [0.11, 0.11, 0.11]),
  ], SKIP_THR);
  assert.deepStrictEqual(Object.keys(got).sort(), ["a", "b"]);
  for (const k of ["a", "b"]) {
    assert.strictEqual(got[k].flipped, 0, `${k}.flipped`);
    assert.ok(Math.abs(got[k].medianD) <= 0.02, `${k}.medianD`);
    assert.strictEqual(got[k].pass, true, `${k}.pass`);
  }
  assert.strictEqual(got.a.n, 2);
  assert.strictEqual(got.b.n, 1);
});
caseEnd();
