"use strict";
// Tests: bin/lib/qcd-kpi/sets/v2.json
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-2020, set-v2, schema, id-stability
// Protects the QCD-KPI set v2 contract: v2 keeps the ten v1 rows deep-equal to v1 as whole
// rows, so moving to v2 cannot move a v1 line, and adds C3 (test-to-code line ratio)
// as a tracking row with no SOFT/HARD line, read from the gh-pr-test-code-ratio source.
// TL3 gap: none — pure data checked through set.js.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const SET = F.load("bin/lib/qcd-kpi/set.js");
const V2 = path.join(path.dirname(F.V1), "v2.json");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const v1 = () => read(F.V1);
const v2 = () => read(V2);
const V1_IDS = ["C1", "C2", "D1", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"];

caseBegin("v2-loads-and-validates", "bin/lib/qcd-kpi/sets/v2.json");
test("2020: v2.json loads through loadSet, passes validateSet, and is version 2", () => {
  const s = SET.loadSet(V2);
  assert.deepStrictEqual(SET.validateSet(s), { ok: true, errors: [] });
  assert.strictEqual(s.version, 2);
});
test("2020: v1 and v2 together pass validateIdStability", () => {
  assert.deepStrictEqual(SET.validateIdStability([v1(), v2()]), { ok: true, errors: [] });
});
test("2020: v2 holds the ten v1 ids plus C3, and nothing else", () => {
  assert.deepStrictEqual(v2().kpis.map((k) => k.id).sort(), [...V1_IDS, "C3"].sort());
});
caseEnd();

caseBegin("v2-keeps-v1-lines", "bin/lib/qcd-kpi/sets/v2.json");
test("2020: each v1 row is deep-equal in v2 as a whole row, every field included", () => {
  const byId = (s) => Object.fromEntries(s.kpis.map((k) => [k.id, k]));
  const a = byId(v1());
  const b = byId(v2());
  for (const id of V1_IDS) assert.deepStrictEqual(b[id], a[id], id);
});
test("2020: each v1 row keeps its definition_hash in v2", () => {
  const hashes = (s) => Object.fromEntries(s.kpis.filter((k) => V1_IDS.includes(k.id)).map((k) => [k.id, SET.definitionHash(k)]));
  assert.deepStrictEqual(hashes(v2()), hashes(v1()));
});
caseEnd();

caseBegin("v2-c3-row", "bin/lib/qcd-kpi/sets/v2.json");
test("2020: C3 is a weekly deterministic tracking row with no SOFT/HARD line, owned by the test PM", () => {
  const c3 = v2().kpis.find((k) => k.id === "C3");
  assert.ok(c3, "v2 has no C3");
  assert.deepStrictEqual([c3.unit, c3.window, c3.method, c3.cadence, c3.source, c3.good, c3.baseline, c3.soft, c3.hard],
    ["ratio", { days: 30 }, "deterministic", "weekly", "gh-pr-test-code-ratio", "down", { mode: "tracking" }, [], []]);
  assert.strictEqual(c3.owner_pm, v1().kpis.find((k) => k.id === "Q2").owner_pm);
  assert.strictEqual(c3.formula && c3.formula.kind, "median");
});
test("2020: C3 carries every field all v1 rows share", () => {
  const c3 = v2().kpis.find((k) => k.id === "C3");
  const rows = v1().kpis;
  const shared = Object.keys(rows[0]).filter((key) => rows.every((k) => Object.prototype.hasOwnProperty.call(k, key)));
  assert.deepStrictEqual(shared.filter((key) => !(c3 && Object.prototype.hasOwnProperty.call(c3, key))), [], "C3 lacks these fields");
});
test("2020: C3's priority follows every v1 row", () => {
  const c3 = v2().kpis.find((k) => k.id === "C3");
  assert.ok(c3 && v1().kpis.every((k) => k.priority < c3.priority), `C3 priority ${c3 && c3.priority}`);
});
caseEnd();
