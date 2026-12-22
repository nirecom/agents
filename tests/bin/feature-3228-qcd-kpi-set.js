"use strict";
// Tests: bin/lib/qcd-kpi/set.js, bin/lib/qcd-kpi/sets/v1.json
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3228, issue-3328, schema, id-stability, definition-hash
// #3228 S1: the QCD-KPI set schema, the v1 set (the ten #3218 v3.1 rows) and the id stability rules
// (outline "id stability test"):a duplicate id in one version, and a changed meaning field (unit, subject,
// window, formula) under a reused id, both fail; thresholds, sources and owners may change; an id that
// vanished may come back with the same meaning.
// Assumed API (bin/lib/qcd-kpi/set.js): loadSet(path) -> set; validateSet(set) -> {ok, errors[]};
// validateIdStability(sets[]) -> {ok, errors[]} (sets oldest first); definitionHash(row) -> hex string.
// Set shape: {version, adopted_at, kpis: [row]}.
// TL3 gap: none — pure data and pure functions.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const SET = F.load("bin/lib/qcd-kpi/set.js");
const JUDGE = F.load("bin/lib/qcd-kpi/judge.js");
const v1 = () => JSON.parse(fs.readFileSync(F.V1, "utf8"));
const byId = (id) => {
  const r = v1().kpis.find((k) => k.id === id);
  assert.ok(r, `v1 has no row ${id}`);
  return r;
};
const kinds = (line) => (line || []).map((t) => t.kind).sort();
const term = (line, kind) => (line || []).find((t) => t.kind === kind);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

caseBegin("v1-loads-and-validates", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: v1.json loads through loadSet and passes validateSet", () => {
  const s = SET.loadSet(F.V1);
  const r = SET.validateSet(s);
  assert.deepStrictEqual([r.ok, r.errors], [true, []]);
  assert.strictEqual(s.version, 1);
  assert.match(String(s.adopted_at), /^\d{4}-\d{2}-\d{2}/);
});
test("3228 S1: v1 holds exactly the ten #3218 v3.1 ids", () => {
  assert.deepStrictEqual(v1().kpis.map((k) => k.id).sort(), ["C1", "C2", "D1", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]);
});
test("3228 S1: v1 is stable on its own (no duplicate id)", () => {
  assert.strictEqual(SET.validateIdStability([v1()]).ok, true);
});
caseEnd();

caseBegin("v1-q1-tracking-lines", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: Q1 is tracking with SOFT [ratio 0.01] and HARD [ratio 0.02] only", () => {
  const q1 = byId("Q1");
  assert.strictEqual(q1.baseline.mode, "tracking");
  assert.deepStrictEqual([q1.soft, q1.hard], [[{ kind: "ratio", tolerance: 0.01 }], [{ kind: "ratio", tolerance: 0.02 }]]);
});
test("3228 S1: Q1 at baseline 680 -> SOFT (WARN since #3328) line 686.8, HARD line 693.6", () => {
  const q1 = SET.loadSet(F.V1).kpis.find((k) => k.id === "Q1");
  const at = (v) => JUDGE.judge(q1, { value: v }, 680, new Date("2026-12-05T03:00:00Z"), { adoptedAt: "2026-12-01" });
  assert.deepStrictEqual([at(686.7).warn.breached, at(686.9).warn.breached], [false, true]);
  assert.deepStrictEqual([at(693.5).hard.breached, at(693.7).hard.breached], [false, true]);
});
caseEnd();

caseBegin("v1-q2-tracking-and-linear-target", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: Q2 is tracking good=down, SOFT [abs 0], HARD [ratio 0, target linear]", () => {
  const q2 = byId("Q2");
  assert.deepStrictEqual([q2.baseline.mode, q2.good], ["tracking", "down"]);
  assert.deepStrictEqual(q2.soft, [{ kind: "abs", value: 0 }]);
  assert.deepStrictEqual(kinds(q2.hard), ["ratio", "target"]);
  assert.strictEqual(term(q2.hard, "ratio").tolerance, 0);
});
test("3228 S1: Q2 target runs from 50 at adopted_at to 0 at adopted_at + 35 days", () => {
  const t = term(byId("Q2").hard, "target");
  const adopted = v1().adopted_at;
  assert.strictEqual(t.shape, "linear");
  assert.strictEqual(t.value, 0);
  assert.deepStrictEqual([t.start && t.start.value, t.start && String(t.start.date).slice(0, 10)], [50, String(adopted).slice(0, 10)]);
  assert.strictEqual(days(adopted, t.due), 35);
});
test("3228 S1: Q2 is owned by the test PM", () => {
  assert.strictEqual(byId("Q2").owner_pm, "pm-yhr35mtcfy");
});
caseEnd();

caseBegin("v1-q4-two-components", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: Q4 is fixed at 6 over a 30-day window, measured daily", () => {
  const q4 = byId("Q4");
  assert.deepStrictEqual([q4.baseline, q4.window && q4.window.days, q4.cadence], [{ mode: "fixed", value: 6 }, 30, "daily"]);
});
test("3228 S1: Q4 SOFT reads value, HARD reads the high component", () => {
  const q4 = byId("Q4");
  assert.deepStrictEqual(q4.soft, [{ kind: "abs", value: 0 }]);
  assert.deepStrictEqual(q4.hard, [{ kind: "abs", value: 0, on: "high" }]);
});
test("3228 S1: Q4 HARD waits for #3229 to close; SOFT has no activation", () => {
  const a = byId("Q4").activation || {};
  assert.deepStrictEqual(a.hard, [{ kind: "issue-closed", issue: 3229 }]);
  assert.strictEqual(a.soft, undefined);
});
caseEnd();

caseBegin("v1-deterministic-and-jev-parts", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: Q3 and Q5 are deterministic rows with a jev_part", () => {
  for (const id of ["Q3", "Q5"]) {
    const r = byId(id);
    assert.strictEqual(r.method, "deterministic", id);
    assert.strictEqual(r.jev_part && r.jev_part.method, "jev", id);
  }
});
test("3228 S1: no other row carries a jev_part", () => {
  assert.deepStrictEqual(v1().kpis.filter((k) => k.jev_part).map((k) => k.id).sort(), ["Q3", "Q5"]);
});
caseEnd();

caseBegin("v1-fixed-rows-lines", "bin/lib/qcd-kpi/sets/v1.json");
test("3228 S1: Q7, Q5, C1, C2 are fixed with SOFT [abs] and HARD [ratio 0, target deadline 2027-01-31]", () => {
  for (const id of ["Q7", "Q5", "C1", "C2"]) {
    const r = byId(id);
    assert.strictEqual(r.baseline.mode, "fixed", id);
    assert.deepStrictEqual(kinds(r.soft), ["abs"], id);
    assert.deepStrictEqual(kinds(r.hard), ["ratio", "target"], id);
    assert.strictEqual(term(r.hard, "ratio").tolerance, 0, id);
    const t = term(r.hard, "target");
    assert.deepStrictEqual([t.shape, String(t.due).slice(0, 10), t.value], ["deadline", "2027-01-31", term(r.soft, "abs").value], id);
  }
});
// Source: #3218 v3.1 comment (2026-12-04, issuecomment-7330926599) §1 table, columns
// baseline value / SOFT / HARD:Q7 21 / 11 / 21-or-11, Q5 8.6 / 5 / 8.6-or-5, C1 24.7 / 20 / 24.7-or-20, C2 5 / 4 / 5-or-4.
// The ratio KPIs (Q5, C1) are in percent, as that table's "unit" column says.
const FIXED = { Q7: [21, 11], Q5: [8.6, 5], C1: [24.7, 20], C2: [5, 4] };
for (const [id, [base, goal]] of Object.entries(FIXED)) {
  test(`3228 S1: ${id} defaults are baseline ${base}, SOFT abs ${goal}, HARD target ${goal} (#3218 v3.1)`, () => {
    const r = byId(id);
    assert.deepStrictEqual([r.baseline.value, term(r.soft, "abs").value, term(r.hard, "target").value], [base, goal, goal]);
  });
}
test("3228 S1: the ratio KPIs Q3, Q5, C1 are in percent (unit %)", () => {
  assert.deepStrictEqual(["Q3", "Q5", "C1"].map((id) => byId(id).unit), ["%", "%", "%"]);
});
test("3228 S1: Q6 and D1 lines are 24 h / 168 h; Q3 lines are 5 % / 20 %", () => {
  for (const id of ["Q6", "D1"]) assert.deepStrictEqual([byId(id).soft, byId(id).hard], [[{ kind: "abs", value: 24 }], [{ kind: "abs", value: 168 }]], id);
  assert.deepStrictEqual([byId("Q3").soft, byId("Q3").hard], [[{ kind: "abs", value: 5 }], [{ kind: "abs", value: 20 }]]);
});
test("3228 S1: C1 formula carries the conversion weights", () => {
  assert.deepStrictEqual(byId("C1").formula.weights, { input: 1, cache_write: 1.25, cache_read: 0.1, output: 5 });
});
test("3228 S1: owner_pm is a PM id; every row but Q2 is the workflow PM", () => {
  for (const r of v1().kpis) assert.match(r.owner_pm, F.PM_ID_RE, r.id);
  assert.deepStrictEqual([...new Set(v1().kpis.filter((k) => k.id !== "Q2").map((k) => k.owner_pm))], ["pm-q3ivka33t2"]);
});
test("3228 S1: every row's source and cadence are set", () => {
  for (const r of v1().kpis) {
    assert.ok(typeof r.source === "string" && r.source !== "", `${r.id} source`);
    assert.ok(["daily", "weekly"].includes(r.cadence), `${r.id} cadence ${r.cadence}`);
  }
});
caseEnd();

caseBegin("schema-validation", "bin/lib/qcd-kpi/set.js");
test("3228 S1: a minimal fixture set is valid", () => {
  const r = SET.validateSet(F.set(1, [F.row("A1")]));
  assert.deepStrictEqual([r.ok, r.errors], [true, []]);
});
const BAD = [
  ["missing id", (r) => { delete r.id; }],
  ["unknown method", (r) => { r.method = "guess"; }],
  ["unknown cadence", (r) => { r.cadence = "hourly"; }],
  ["unknown good", (r) => { r.good = "sideways"; }],
  ["unknown baseline mode", (r) => { r.baseline = { mode: "drifting" }; }],
  ["fixed baseline without a value", (r) => { r.baseline = { mode: "fixed" }; }],
  ["two terms of one kind in one line", (r) => { r.warn = [{ kind: "abs", value: 1 }, { kind: "abs", value: 2 }]; }],
  ["unknown term kind", (r) => { r.hard = [{ kind: "vibes", value: 1 }]; }],
  ["target without due", (r) => { r.hard = [{ kind: "target", value: 1, shape: "deadline" }]; }],
  ["target with an unknown shape", (r) => { r.hard = [{ kind: "target", value: 1, due: "2027-01-31", shape: "curve" }]; }],
  ["owner_pm not a PM id", (r) => { r.owner_pm = "PM-workflow"; }],
  ["missing unit", (r) => { delete r.unit; }],
  ["missing formula", (r) => { delete r.formula; }],
];
for (const [what, mutate] of BAD) {
  test(`3228 S1: validateSet rejects ${what}`, () => {
    const r = F.row("A1");
    mutate(r);
    const out = SET.validateSet(F.set(1, [r]));
    assert.strictEqual(out.ok, false, what);
    assert.ok(Array.isArray(out.errors) && out.errors.length > 0, `${what}: errors ${JSON.stringify(out.errors)}`);
  });
}
test("3228 S1: validateSet rejects a set without version", () => {
  const s = F.set(1, [F.row("A1")]);
  delete s.version;
  assert.strictEqual(SET.validateSet(s).ok, false);
});
test("3228 S1: an optional on / jev_part / activation is accepted", () => {
  const r = F.row("A1", { hard: [{ kind: "abs", value: 0, on: "high" }], jev_part: { method: "jev", desc: "sample" }, activation: { hard: [{ kind: "issue-closed", issue: 1 }] } });
  assert.strictEqual(SET.validateSet(F.set(1, [r])).ok, true);
});
caseEnd();

caseBegin("definition-hash-fields", "bin/lib/qcd-kpi/set.js");
test("3228 S1: definitionHash is a sha256 hex of the meaning fields", () => {
  assert.match(SET.definitionHash(F.row("A1")), /^[0-9a-f]{64}$/);
});
test("3228 S1: thresholds, source, owner, cadence, priority, title do not change the hash", () => {
  const h = SET.definitionHash(F.row("A1"));
  const other = F.row("A1", { warn: [{ kind: "ratio", tolerance: 0.3 }], hard: [{ kind: "abs", value: 99 }], source: "other", owner_pm: "pm-other00001", cadence: "weekly", priority: 9, title: "renamed", baseline: { mode: "tracking" } });
  assert.strictEqual(SET.definitionHash(other), h);
});
test("3228 S1: unit, subject, window, formula each change the hash", () => {
  const h = SET.definitionHash(F.row("A1"));
  for (const [field, value] of [["unit", "h"], ["subject", "other"], ["window", { days: 30 }], ["formula", { kind: "median" }]]) {
    assert.notStrictEqual(SET.definitionHash(F.row("A1", { [field]: value })), h, field);
  }
});
test("3228 S1: the hash ignores key order inside the meaning fields", () => {
  const a = F.row("A1", { formula: { kind: "share", weights: { input: 1, output: 5 } } });
  const b = F.row("A1", { formula: { weights: { output: 5, input: 1 }, kind: "share" } });
  assert.strictEqual(SET.definitionHash(a), SET.definitionHash(b));
});
test("3228 S1: changing a C1-style weight changes the hash", () => {
  const a = F.row("A1", { formula: { kind: "share", weights: { input: 1, output: 5 } } });
  const b = F.row("A1", { formula: { kind: "share", weights: { input: 1, output: 4 } } });
  assert.notStrictEqual(SET.definitionHash(a), SET.definitionHash(b));
});
caseEnd();

caseBegin("id-stability-rules", "bin/lib/qcd-kpi/set.js");
const fv1 = F.set(1, [F.row("A1"), F.row("B1")]);
test("3228 S1 rule 1: a duplicate id in one version fails", () => {
  const out = SET.validateIdStability([F.set(1, [F.row("A1"), F.row("A1")])]);
  assert.strictEqual(out.ok, false);
  assert.ok(out.errors.join("\n").includes("A1"), JSON.stringify(out.errors));
});
test("3228 S1 rule 2: thresholds, source and owner may change under the same id", () => {
  const fv2 = F.set(2, [F.row("A1", { warn: [{ kind: "abs", value: 1 }], source: "s2", owner_pm: "pm-other00001" }), F.row("B1")]);
  assert.deepStrictEqual(SET.validateIdStability([fv1, fv2]), { ok: true, errors: [] });
});
for (const [field, value] of [["unit", "h"], ["subject", "other"], ["window", { days: 30 }], ["formula", { kind: "median" }]]) {
  test(`3228 S1 rule 2: a changed ${field} under a reused id fails`, () => {
    const fv2 = F.set(2, [F.row("A1", { [field]: value }), F.row("B1")]);
    const out = SET.validateIdStability([fv1, fv2]);
    assert.strictEqual(out.ok, false, field);
    assert.ok(out.errors.join("\n").includes("A1"), JSON.stringify(out.errors));
  });
}
test("3228 S1 rule 2: the meaning is compared against every past version, not only the last", () => {
  const fv2 = F.set(2, [F.row("A1")]);
  const fv3 = F.set(3, [F.row("A1"), F.row("B1", { unit: "h" })]);
  assert.strictEqual(SET.validateIdStability([fv1, fv2, fv3]).ok, false);
});
test("3228 S1 rule 3: an id that vanished may return with the same meaning", () => {
  const fv2 = F.set(2, [F.row("A1")]);
  const fv3 = F.set(3, [F.row("A1"), F.row("B1", { hard: [{ kind: "abs", value: 40 }] })]);
  assert.deepStrictEqual(SET.validateIdStability([fv1, fv2, fv3]), { ok: true, errors: [] });
});
test("3228 S1: a new meaning under a new id passes", () => {
  const fv2 = F.set(2, [F.row("A1"), F.row("B1"), F.row("A2", { unit: "h" })]);
  assert.strictEqual(SET.validateIdStability([fv1, fv2]).ok, true);
});
caseEnd();

caseBegin("shipped-sets-are-stable", "bin/lib/qcd-kpi/set.js");
test("3228 S1: every shipped set under sets/ passes validateSet and, together, validateIdStability", () => {
  const dir = path.dirname(F.V1);
  const files = fs.readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => Number(a.slice(1, -5)) - Number(b.slice(1, -5)));
  assert.ok(files.includes("v1.json"), `files ${files}`);
  const sets = files.map((f) => SET.loadSet(path.join(dir, f)));
  for (const s of sets) assert.strictEqual(SET.validateSet(s).ok, true, `v${s.version}`);
  assert.strictEqual(SET.validateIdStability(sets).ok, true);
});
caseEnd();
