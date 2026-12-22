"use strict";
// Tests: bin/lib/qcd-kpi/judge.js, bin/lib/qcd-kpi/baseline.js, bin/lib/qcd-kpi/activation.js, bin/lib/qcd-kpi/env.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3228, issue-3328, judge, baseline, activation, env-override
// #3228 S2 (detail plan): the one judge for every QCD-KPI — OR of terms, strict boundary, `on` components,
// tracking baselines that only move in the good direction, reference: true while activation is unmet.
// Assumed API: judge(row, m, baseline, now, {adoptedAt, activation?: {warn?, hard?: {met, reason}}}) -> {warn|hard:
// {breached, terms[], reference, reasons[]}} (#3328: `warn` was `soft`); resolveBaseline(row, prev, value, hash);
// evaluate(conds, {gh}) -> {met, reason}; applyEnvOverrides(row, envMap); envWarnings(envMap, kpis) -> string[] (#3328 S4).
// TL3 gap: none — pure functions; gh is a stub.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("./feature-3228-qcd-kpi/fixture");

const J = F.load("bin/lib/qcd-kpi/judge.js");
const B = F.load("bin/lib/qcd-kpi/baseline.js");
const A = F.load("bin/lib/qcd-kpi/activation.js");
const E = F.load("bin/lib/qcd-kpi/env.js");
const NOW = new Date("2026-12-08T03:00:00Z");
const ADOPTED = "2026-12-01";
const judge = (row, m, baseline, now, opts) => J.judge(row, m, baseline, now || NOW, Object.assign({ adoptedAt: ADOPTED }, opts || {}));
const lineOf = (warn, hard, over) => F.row("A1", Object.assign({ warn, hard }, over || {}));

caseBegin("abs-and-ratio-boundaries", "bin/lib/qcd-kpi/judge.js");
test("3228 S2: abs, good=down -> breaks only above the value", () => {
  const r = lineOf([{ kind: "abs", value: 10 }], []);
  assert.deepStrictEqual([judge(r, { value: 10 }, 0).warn.breached, judge(r, { value: 11 }, 0).warn.breached], [false, true]);
});
test("3228 S2: abs, good=up -> breaks only below the value", () => {
  const r = lineOf([{ kind: "abs", value: 10 }], [], { good: "up" });
  assert.deepStrictEqual([judge(r, { value: 10 }, 0).warn.breached, judge(r, { value: 9 }, 0).warn.breached], [false, true]);
});
test("3228 S2: ratio, good=down -> value > baseline x (1 + tol); equal is not a breach", () => {
  const r = lineOf([{ kind: "ratio", tolerance: 0.5 }], []);
  assert.deepStrictEqual([judge(r, { value: 150 }, 100).warn.breached, judge(r, { value: 151 }, 100).warn.breached], [false, true]);
});
test("3228 S2: ratio, good=up -> value < baseline x (1 - tol); equal is not a breach", () => {
  const r = lineOf([{ kind: "ratio", tolerance: 0.5 }], [], { good: "up" });
  assert.deepStrictEqual([judge(r, { value: 50 }, 100).warn.breached, judge(r, { value: 49 }, 100).warn.breached], [false, true]);
});
test("3228 S2: ratio with tolerance 0 -> any step past the baseline breaks", () => {
  const r = lineOf([], [{ kind: "ratio", tolerance: 0 }]);
  assert.deepStrictEqual([judge(r, { value: 40 }, 40).hard.breached, judge(r, { value: 41 }, 40).hard.breached], [false, true]);
});
caseEnd();

caseBegin("or-of-terms", "bin/lib/qcd-kpi/judge.js");
test("3228 S2: one breached term breaks the line; terms names only the breached kinds", () => {
  const r = lineOf([], [{ kind: "ratio", tolerance: 0 }, { kind: "abs", value: 100 }]);
  const out = judge(r, { value: 50 }, 40).hard;
  assert.deepStrictEqual([out.breached, out.terms], [true, ["ratio"]]);
});
test("3228 S2: both terms breached -> both kinds listed", () => {
  const r = lineOf([], [{ kind: "ratio", tolerance: 0 }, { kind: "abs", value: 45 }]);
  assert.deepStrictEqual(judge(r, { value: 50 }, 40).hard.terms.slice().sort(), ["abs", "ratio"]);
});
test("3228 S2: no term breached -> breached false and terms []", () => {
  const r = lineOf([{ kind: "abs", value: 100 }], [{ kind: "abs", value: 200 }]);
  const out = judge(r, { value: 1 }, 1);
  assert.deepStrictEqual([out.warn.breached, out.warn.terms, out.hard.breached, out.hard.terms], [false, [], false, []]);
});
test("3228 S2: WARN and HARD are judged independently", () => {
  const r = lineOf([{ kind: "abs", value: 10 }], [{ kind: "abs", value: 20 }]);
  const out = judge(r, { value: 15 }, 0);
  assert.deepStrictEqual([out.warn.breached, out.hard.breached], [true, false]);
});
caseEnd();

caseBegin("target-deadline-and-linear", "bin/lib/qcd-kpi/judge.js");
const deadline = { kind: "target", value: 5, due: "2027-01-31", shape: "deadline" };
test("3228 S2: deadline before due -> no breach even when worse than the target", () => {
  assert.strictEqual(judge(lineOf([], [deadline]), { value: 9 }, 0, new Date("2027-01-30T23:00:00Z")).hard.breached, false);
});
test("3228 S2: deadline at or after due -> breaks when worse than the target", () => {
  const r = lineOf([], [deadline]);
  assert.strictEqual(judge(r, { value: 9 }, 0, new Date("2027-01-31T00:00:00Z")).hard.breached, true);
  assert.strictEqual(judge(r, { value: 5 }, 0, new Date("2027-02-02T00:00:00Z")).hard.breached, false);
});
test("3228 S2: linear -> the line at now runs straight from start to due", () => {
  // 50 at 2026-12-01 -> 0 at 2027-01-05 (35 days): 40 at 2026-12-08.
  const r = lineOf([], [{ kind: "target", value: 0, due: "2027-01-05", shape: "linear", start: { date: "2026-12-01", value: 50 } }]);
  const at = (v) => judge(r, { value: v }, 100, new Date("2026-12-08T00:00:00Z")).hard.breached;
  assert.deepStrictEqual([at(40), at(41)], [false, true]);
});
test("3228 S2: linear without start -> starts at adopted_at and the baseline", () => {
  // baseline 70 at adoption -> 0 at due: 56 one fifth of the way (2026-12-08).
  const r = lineOf([], [{ kind: "target", value: 0, due: "2027-01-05", shape: "linear" }]);
  const at = (v) => judge(r, { value: v }, 70, new Date("2026-12-08T00:00:00Z")).hard.breached;
  assert.deepStrictEqual([at(56), at(57)], [false, true]);
});
caseEnd();

caseBegin("on-component", "bin/lib/qcd-kpi/judge.js");
test("3228 S2: a term with on reads that component, not value", () => {
  const r = lineOf([{ kind: "abs", value: 0 }], [{ kind: "abs", value: 0, on: "high" }], { baseline: { mode: "fixed", value: 6 } });
  const out = judge(r, { value: 3, components: { high: 0 } }, 6);
  assert.deepStrictEqual([out.warn.breached, out.hard.breached], [true, false]);
  assert.strictEqual(judge(r, { value: 3, components: { high: 1 } }, 6).hard.breached, true);
});
test("3228 S2: a missing component -> the term does not break and the reason names it", () => {
  const r = lineOf([], [{ kind: "abs", value: 0, on: "high" }]);
  const out = judge(r, { value: 3, components: {} }, 6).hard;
  assert.strictEqual(out.breached, false);
  assert.ok(Array.isArray(out.reasons) && out.reasons.join(" ").includes("high"), `reasons ${JSON.stringify(out.reasons)}`);
});
caseEnd();

caseBegin("tracking-baseline", "bin/lib/qcd-kpi/baseline.js");
// #2020: resolveBaseline's 4th argument is the definition hash of the row (set.js definitionHash), not the set version.
const SET = F.load("bin/lib/qcd-kpi/set.js");
const tracking = (good) => F.row("A1", { good, baseline: { mode: "tracking" } });
const HASH = SET.definitionHash(tracking("down"));
const prev = (baseline, over) => F.ledgerRow(Object.assign({ kpi_id: "A1", kpi_set_version: 1, definition_hash: HASH, baseline }, over || {}));
test("3228 S2: fixed -> the set value, whatever the ledger says", () => {
  assert.strictEqual(B.resolveBaseline(F.row("A1", { baseline: { mode: "fixed", value: 6 } }), prev(99), 3, HASH), 6);
});
test("3228 S2: tracking with no earlier row -> this measurement is the baseline", () => {
  assert.strictEqual(B.resolveBaseline(tracking("down"), null, 42, HASH), 42);
});
test("3228 S2: tracking, good=down -> moves down only", () => {
  assert.deepStrictEqual([B.resolveBaseline(tracking("down"), prev(40), 35, HASH), B.resolveBaseline(tracking("down"), prev(40), 45, HASH)], [35, 40]);
});
test("3228 S2: tracking, good=up -> moves up only", () => {
  assert.deepStrictEqual([B.resolveBaseline(tracking("up"), prev(40), 45, HASH), B.resolveBaseline(tracking("up"), prev(40), 35, HASH)], [45, 40]);
});
test("2020: tracking with a previous row of another definition_hash restarts from this measurement", () => {
  const other = prev(40, { definition_hash: SET.definitionHash(F.row("A1", { subject: "another meaning" })) });
  assert.strictEqual(B.resolveBaseline(tracking("down"), other, 45, HASH), 45);
});
test("2020: the same definition_hash carries the baseline over a set version change", () => {
  assert.strictEqual(B.resolveBaseline(tracking("down"), prev(40, { kpi_set_version: 1 }), 45, HASH), 40);
  assert.strictEqual(B.resolveBaseline(tracking("up"), prev(40, { kpi_set_version: 7 }), 35, HASH), 40);
});
test("3228 S2: an unmeasured previous row carries no baseline", () => {
  assert.strictEqual(B.resolveBaseline(tracking("down"), prev(null, { status: "unmeasured", value: null }), 45, HASH), 45);
});
test("3228 S2: Q2 shape — above the minimum so far breaks HARD ratio 0; the first measurement does not", () => {
  const q2 = F.row("Q2", { good: "down", baseline: { mode: "tracking" }, warn: [{ kind: "abs", value: 0 }], hard: [{ kind: "ratio", tolerance: 0 }] });
  const h = SET.definitionHash(q2);
  const worse = B.resolveBaseline(q2, prev(40, { kpi_id: "Q2", definition_hash: h }), 41, h);
  assert.deepStrictEqual([worse, judge(q2, { value: 41 }, worse).hard.breached], [40, true]);
  const first = B.resolveBaseline(q2, null, 41, h);
  assert.strictEqual(judge(q2, { value: 41 }, first).hard.breached, false);
  const better = B.resolveBaseline(q2, prev(40, { kpi_id: "Q2", definition_hash: h }), 38, h);
  assert.deepStrictEqual([better, judge(q2, { value: 38 }, better).hard.breached], [38, false]);
});
caseEnd();

caseBegin("env-overrides", "bin/lib/qcd-kpi/env.js");
// #3328 S4: the id's `-` becomes `_` (QCD_D_OIS_WARN_RATIO); the line is WARN|HARD; old names are not aliases.
const envRow = () => F.row("D-OIS", { warn: [{ kind: "ratio", tolerance: 0.01 }], hard: [{ kind: "ratio", tolerance: 0.02 }, { kind: "abs", value: 900 }, { kind: "target", value: 0, due: "2027-01-31", shape: "deadline" }] });
const termOf = (line, kind) => line.find((t) => t.kind === kind);
test("3328 S4: QCD_<ID>_<LINE>_<KIND> with a hyphenated id replaces that term's number", () => {
  const out = E.applyEnvOverrides(envRow(), { QCD_D_OIS_WARN_RATIO: "0.05", QCD_D_OIS_HARD_ABS: "950", QCD_D_OIS_HARD_TARGET: "3" });
  assert.deepStrictEqual([termOf(out.warn, "ratio").tolerance, termOf(out.hard, "abs").value, termOf(out.hard, "target").value, termOf(out.hard, "ratio").tolerance], [0.05, 950, 3, 0.02]);
});
test("3228 S2: another id's variable, a non-number and an absent term are ignored", () => {
  const out = E.applyEnvOverrides(envRow(), { QCD_Q_XFD_WARN_RATIO: "0.5", QCD_D_OIS_HARD_RATIO: "abc", QCD_D_OIS_WARN_ABS: "7" });
  assert.deepStrictEqual(out.warn, [{ kind: "ratio", tolerance: 0.01 }]);
  assert.strictEqual(termOf(out.hard, "ratio").tolerance, 0.02);
});
test("3328 S4: an old-form name (QCD_Q1_SOFT_RATIO) is not an alias and changes nothing", () => {
  const out = E.applyEnvOverrides(envRow(), { QCD_Q1_SOFT_RATIO: "0.05", QCD_Q1_HARD_ABS: "950" });
  assert.deepStrictEqual([termOf(out.warn, "ratio").tolerance, termOf(out.hard, "abs").value], [0.01, 900]);
});
test("3328 S4: the raw-hyphen spelling QCD_D-OIS_WARN_RATIO is not read", () => {
  assert.strictEqual(termOf(E.applyEnvOverrides(envRow(), { "QCD_D-OIS_WARN_RATIO": "0.05" }).warn, "ratio").tolerance, 0.01);
});
test("3228 S2: the input row is not mutated", () => {
  const r = envRow();
  E.applyEnvOverrides(r, { QCD_D_OIS_WARN_RATIO: "0.05" });
  assert.strictEqual(r.warn[0].tolerance, 0.01);
});
test("3228 S2: the judged line follows the override", () => {
  const r = E.applyEnvOverrides(envRow(), { QCD_D_OIS_WARN_RATIO: "0.05" });
  assert.deepStrictEqual([judge(envRow(), { value: 104 }, 100).warn.breached, judge(r, { value: 104 }, 100).warn.breached], [true, false]);
});
caseEnd();

caseBegin("env-warnings", "bin/lib/qcd-kpi/env.js");
const KPIS = [envRow(), F.row("Q-XFD")];
test("3328 S4: every name a KPI owns -> no warning", () => {
  assert.deepStrictEqual(E.envWarnings({ QCD_D_OIS_WARN_RATIO: "0.05", QCD_Q_XFD_HARD_ABS: "3" }, KPIS), []);
});
test("3328 S4: a known id whose line has no term of that kind -> one ignored warning per name", () => {
  // D-OIS has abs and target on HARD only; Q-XFD has no ratio term.
  for (const name of ["QCD_D_OIS_WARN_ABS", "QCD_D_OIS_WARN_TARGET", "QCD_Q_XFD_HARD_RATIO"]) {
    assert.deepStrictEqual(E.envWarnings({ [name]: "1" }, KPIS), [`qcd-kpi: .env ${name} matches no KPI of the set and is ignored`]);
  }
});
test("3328 S4: every (line, kind) a term exists for -> no warning", () => {
  const env = { QCD_D_OIS_WARN_RATIO: "1", QCD_D_OIS_HARD_RATIO: "1", QCD_D_OIS_HARD_ABS: "1", QCD_D_OIS_HARD_TARGET: "1", QCD_Q_XFD_WARN_ABS: "1", QCD_Q_XFD_HARD_ABS: "1" };
  assert.deepStrictEqual(E.envWarnings(env, KPIS), []);
});
test("3328 S4: an old-form name -> one warning that names the new spelling", () => {
  const w = E.envWarnings({ QCD_Q1_SOFT_RATIO: "0.05" }, KPIS);
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.ok(w[0].includes("QCD_Q1_SOFT_RATIO") && w[0].includes("QCD_D_OIS_WARN_RATIO"), w[0]);
});
test("3328 S4: an old-form HARD name maps to the new id's HARD name", () => {
  const w = E.envWarnings({ QCD_Q2_HARD_ABS: "1" }, KPIS);
  assert.ok(w.length === 1 && w[0].includes("QCD_Q_XFD_HARD_ABS"), JSON.stringify(w));
});
test("3328 S4: an orphan name of no KPI -> one warning per name, without a suggested name", () => {
  const w = E.envWarnings({ QCD_Z_ZZZ_WARN_ABS: "1", QCD_D_OIS_HARD_TARGET: "2", QCD_NOPE_HARD_RATIO: "3" }, KPIS);
  assert.strictEqual(w.length, 2, JSON.stringify(w));
  assert.ok(w.some((l) => l.includes("QCD_Z_ZZZ_WARN_ABS")) && w.some((l) => l.includes("QCD_NOPE_HARD_RATIO")), JSON.stringify(w));
  assert.ok(!w.some((l) => l.includes("QCD_D_OIS_")), JSON.stringify(w));
});
test("3328 S4: QCD_* names outside (ABS|RATIO|TARGET) are not judged", () => {
  assert.deepStrictEqual(E.envWarnings({ QCD_MAX_SESSIONS: "7", QCD_FX_VALUES: "x", QCD_KPI_REPORT_TIME: "09:00", PATH: "/bin" }, KPIS), []);
});
caseEnd();

caseBegin("activation-reference", "bin/lib/qcd-kpi/judge.js");
const q4 = () => F.row("Q-ORC", { baseline: { mode: "fixed", value: 6 }, warn: [{ kind: "abs", value: 0 }], hard: [{ kind: "abs", value: 0, on: "high" }], activation: { hard: [{ kind: "issue-closed", issue: 3229 }] } });
test("3228 S2: activation not met -> the line is still judged and carries reference: true", () => {
  const out = judge(q4(), { value: 2, components: { high: 1 } }, 6, NOW, { activation: { hard: { met: false, reason: "issue #3229 open" } } });
  assert.deepStrictEqual([out.hard.breached, out.hard.reference, out.warn.breached, out.warn.reference], [true, true, true, false]);
});
test("3228 S2: activation met -> reference: false", () => {
  const out = judge(q4(), { value: 2, components: { high: 1 } }, 6, NOW, { activation: { hard: { met: true } } });
  assert.deepStrictEqual([out.hard.breached, out.hard.reference], [true, false]);
});
test("3228 S2: a line with activation but no evaluation passed is reference (safe side)", () => {
  assert.strictEqual(judge(q4(), { value: 2, components: { high: 1 } }, 6, NOW, {}).hard.reference, true);
});
caseEnd();

caseBegin("activation-evaluator", "bin/lib/qcd-kpi/activation.js");
const ghState = (state) => (args) => {
  if (args.includes("issue") && args.includes("view")) return JSON.stringify({ number: 3229, state });
  throw new Error(`unexpected gh ${args.join(" ")}`);
};
test("3228 S2: issue-closed -> met when gh reports CLOSED", () => {
  assert.strictEqual(A.evaluate([{ kind: "issue-closed", issue: 3229 }], { gh: ghState("CLOSED") }).met, true);
});
test("3228 S2: issue-closed -> not met while OPEN", () => {
  assert.strictEqual(A.evaluate([{ kind: "issue-closed", issue: 3229 }], { gh: ghState("OPEN") }).met, false);
});
test("3228 S2: a gh failure -> not met, with a reason", () => {
  const out = A.evaluate([{ kind: "issue-closed", issue: 3229 }], { gh: () => { throw new Error("rate limit"); } });
  assert.strictEqual(out.met, false);
  assert.ok(typeof out.reason === "string" && out.reason !== "", `reason ${out.reason}`);
});
test("3228 S2: an unknown condition kind -> not met, reason names it", () => {
  const out = A.evaluate([{ kind: "moon-phase" }], { gh: ghState("CLOSED") });
  assert.strictEqual(out.met, false);
  assert.ok(String(out.reason).includes("moon-phase"), `reason ${out.reason}`);
});
test("3228 S2: every condition must hold", () => {
  const gh = (args) => JSON.stringify({ state: args.map(String).includes("1") ? "CLOSED" : "OPEN" });
  assert.strictEqual(A.evaluate([{ kind: "issue-closed", issue: 1 }], { gh }).met, true);
  assert.strictEqual(A.evaluate([{ kind: "issue-closed", issue: 1 }, { kind: "issue-closed", issue: 2 }], { gh }).met, false);
});
caseEnd();
