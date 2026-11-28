"use strict";
// Tests: hooks/workflow-state/glossary-check/grant-carry.js
// Tags: TL1, hooks, workflow-state, glossary, glossary-check, grant-carry, scope:issue-specific
// #2962: a grant carries over a glossary-only change (changed exactly ["glossary"]) when the guard
// says its term's matching fields did not move, and lapses with cause "fields" otherwise. #3169: the
// same guard covers artifact + glossary; glossary with the rules or intent_rows lapses with "inputs".
// A grant's `variants` is its approved set; a variant outside it lapses with "variants". A call
// without a guard keeps the pre-#2962 behaviour. staleOutlook gives the same verdict from a record.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const GC = path.resolve(__dirname, "..", "..", "hooks/workflow-state/glossary-check/grant-carry.js");
const gc = () => require(GC);

const FP = (c) => c.repeat(64);
const TERM = "glossary drift";
const I = { artifact: FP("1"), glossary: FP("2"), intent_rows: FP("3"), rules: FP("4") };
const finding = { term: TERM, norm: TERM, variant: "glossary-drift", where: "src/a.js:2" };
const grant = { norm: TERM, fingerprint: FP("a"), reason: "fixture" };
const prev = { fingerprint: FP("a"), inputs: I, findings: [finding], grants: [grant], term_fields: { [TERM]: FP("e") } };
const keysOf = (list, norm) => (list || []).filter((f) => f.norm === norm).map((f) => f.variant);
const termOf = () => TERM;

// carry(changedOver, guard) -> grantCarry over the given input changes; guard omitted when undefined.
function carry(over, guard) {
  const fpResult = { fingerprint: FP("b"), inputs: Object.assign({}, I, over) };
  const args = [prev, fpResult, gc().CARRY_ROLES.check, keysOf, [finding], [finding], termOf];
  if (guard !== undefined) args.push(guard);
  return gc().grantCarry(...args);
}
const carried = (r) => r.carried.length === 1 && r.carried[0].fingerprint === FP("b") && r.expired.length === 0;
const expiredWith = (r, cause) => r.carried.length === 0 && r.expired.length === 1 && r.expired[0].cause === cause;

caseBegin("grantCarry glossary-only branch by the guard", "hooks/workflow-state/glossary-check/grant-carry.js");
test("grantCarry glossary-only branch by the guard", () => {
  const yes = () => true;
  const no = () => false;
  const g = { glossary: FP("8") };
  assert.ok(carried(carry(g, yes)), "glossary-only change, guard true: the grant carries");
  const lapsed = carry(g, no);
  assert.ok(expiredWith(lapsed, "fields"), `glossary-only change, guard false: cause fields (${JSON.stringify(lapsed)})`);
  assert.strictEqual(gc().causeText(lapsed.expired[0]), "its `Identifier` / `Short forms` / heading changed");
  assert.ok(carried(carry({ glossary: FP("8"), artifact: FP("9") }, yes)), "#3169 artifact + glossary, guard true: the grant carries");
  assert.ok(expiredWith(carry({ glossary: FP("8"), rules: FP("9") }, yes), "inputs"), "rules + glossary: cause inputs");
  assert.ok(carried(carry({ artifact: FP("9") }, no)), "artifact-only change carries; the guard is not consulted");
  assert.ok(carried(carry({ rules: FP("9") }, no)), "rules-only change carries; the guard is not consulted");
});
caseEnd();

caseBegin("grantCarry called without a guard keeps the pre-2962 behaviour", "hooks/workflow-state/glossary-check/grant-carry.js");
test("grantCarry called without a guard keeps the pre-2962 behaviour", () => {
  assert.ok(expiredWith(carry({ glossary: FP("8") }), "inputs"), "glossary-only change without a guard: cause inputs");
  assert.ok(carried(carry({ artifact: FP("9") })), "artifact-only change without a guard: carries");
});
caseEnd();

caseBegin("grantCarry glossary-only branch with a new variant of the granted norm", "hooks/workflow-state/glossary-check/grant-carry.js");
test("grantCarry glossary-only branch with a new variant of the granted norm", () => {
  const fpResult = { fingerprint: FP("b"), inputs: Object.assign({}, I, { glossary: FP("8") }) };
  const grown = [finding, Object.assign({}, finding, { variant: "glossarydrift", where: "src/a.js:4" })];
  const r = gc().grantCarry(prev, fpResult, gc().CARRY_ROLES.check, keysOf, [finding], grown, termOf, () => true);
  assert.ok(expiredWith(r, "variants"), `glossary-only change, guard true, a new variant: cause variants (${JSON.stringify(r)})`);
  assert.strictEqual(r.expired[0].norm, TERM);
});
caseEnd();

caseBegin("staleOutlook over a glossary-only change", "hooks/workflow-state/glossary-check/grant-carry.js");
test("staleOutlook over a glossary-only change", () => {
  const roles = gc().CARRY_ROLES.check;
  const same = gc().staleOutlook(prev, ["glossary"], roles, { [TERM]: FP("e") });
  assert.deepStrictEqual(same, { carry: "possible", granted_terms: [TERM] }, "same term fields: carry possible");
  const moved = gc().staleOutlook(prev, ["glossary"], roles, { [TERM]: FP("f") });
  assert.strictEqual(moved.carry, "none", "a moved matching field: carry none");
  assert.deepStrictEqual(moved.granted_terms, [TERM]);
  const both = gc().staleOutlook(prev, ["artifact", "glossary"], roles, { [TERM]: FP("e") });
  assert.strictEqual(both.carry, "possible", "#3169 glossary with the artifact, same term fields: carry possible");
  const bothMoved = gc().staleOutlook(prev, ["artifact", "glossary"], roles, { [TERM]: FP("f") });
  assert.strictEqual(bothMoved.carry, "none", "#3169 glossary with the artifact, a moved matching field: carry none");
  const old = Object.assign({}, prev);
  delete old.term_fields;
  assert.strictEqual(gc().staleOutlook(old, ["glossary"], roles, { [TERM]: FP("e") }).carry, "none",
    "a record without term_fields: carry none (fail-safe)");
  assert.strictEqual(gc().staleOutlook(prev, ["artifact"], roles).carry, "possible", "artifact-only without termFields: as before");
});
caseEnd();

// #3169 fixtures: a grant holding its approved variant set, and a finding of another variant.
const V2 = "glossarydrift";
const other = Object.assign({}, finding, { variant: V2, where: "src/a.js:4" });
const vGrant = Object.assign({}, grant, { variants: [finding.variant, V2] });
// carryV(over, guard, prevFindings, nextFindings, g) -> grantCarry with a grant that carries `variants`.
function carryV(over, guard, prevFindings, nextFindings, g) {
  const p = Object.assign({}, prev, { findings: prevFindings, grants: [g || vGrant] });
  const fpResult = { fingerprint: FP("b"), inputs: Object.assign({}, I, over) };
  return gc().grantCarry(p, fpResult, gc().CARRY_ROLES.check, keysOf, prevFindings, nextFindings, termOf, guard);
}

caseBegin("grantCarry artifact + glossary goes through the guard; rules or intent_rows still lapse (#3169)", "hooks/workflow-state/glossary-check/grant-carry.js");
test("grantCarry artifact + glossary goes through the guard; rules or intent_rows still lapse (#3169)", () => {
  const yes = () => true;
  const no = () => false;
  const ag = { glossary: FP("8"), artifact: FP("9") };
  assert.ok(carried(carry(ag, yes)), "artifact + glossary, guard true: carried");
  const lapsed = carry(ag, no);
  assert.ok(expiredWith(lapsed, "fields"), `artifact + glossary, guard false: cause fields (${JSON.stringify(lapsed)})`);
  assert.ok(expiredWith(carry({ glossary: FP("8"), rules: FP("9") }, yes), "inputs"), "rules + glossary: cause inputs");
  assert.ok(expiredWith(carry({ glossary: FP("8"), artifact: FP("9"), rules: FP("7") }, yes), "inputs"),
    "artifact + rules + glossary: cause inputs");
  assert.ok(expiredWith(carry({ intent_rows: FP("9") }, yes), "inputs"), "an intent_rows change: cause inputs");
  assert.ok(expiredWith(carry({ intent_rows: FP("9"), artifact: FP("7"), glossary: FP("8") }, yes), "inputs"),
    "intent_rows + artifact + glossary: cause inputs");
});
caseEnd();

caseBegin("grantCarry judges new findings against the grant's approved variant set (#3169)", "hooks/workflow-state/glossary-check/grant-carry.js");
test("grantCarry judges new findings against the grant's approved variant set (#3169)", () => {
  const yes = () => true;
  const hitless = carryV({ artifact: FP("9") }, yes, [], [finding, other]);
  assert.ok(carried(hitless), `a hit-less previous record, findings of approved variants: carried (${JSON.stringify(hitless)})`);
  assert.deepStrictEqual(hitless.carried[0].variants, vGrant.variants, "the carried grant keeps its variant set");
  const fresh = Object.assign({}, finding, { variant: "glossary_drift", where: "src/a.js:6" });
  const grown = carryV({ artifact: FP("9") }, yes, [finding], [finding, fresh]);
  assert.ok(expiredWith(grown, "variants"), `a variant outside the set: cause variants (${JSON.stringify(grown)})`);
  const subset = carryV({ artifact: FP("9") }, yes, [finding, other], [other]);
  assert.ok(carried(subset), "a subset of the approved set: carried");
  assert.deepStrictEqual(subset.carried[0].variants, vGrant.variants, "a subset keeps the full approved set, not the subset");
  const ag = carryV({ artifact: FP("9"), glossary: FP("8") }, yes, [], [other]);
  assert.ok(carried(ag), "artifact + glossary, guard true, a hit-less previous record, an approved variant: carried");
  assert.deepStrictEqual(ag.carried[0].variants, vGrant.variants, "every carried grant holds a variants array");
  const glossaryNew = carryV({ glossary: FP("8") }, yes, [finding], [finding, fresh]);
  assert.ok(expiredWith(glossaryNew, "variants"), "glossary-only, guard true, a variant outside the set: cause variants");
});
caseEnd();

caseBegin("staleOutlook treats artifact + glossary like glossary-only (#3169)", "hooks/workflow-state/glossary-check/grant-carry.js");
test("staleOutlook treats artifact + glossary like glossary-only (#3169)", () => {
  const roles = gc().CARRY_ROLES.check;
  const both = ["artifact", "glossary"];
  assert.strictEqual(gc().staleOutlook(prev, both, roles, { [TERM]: FP("e") }).carry, "possible", "same term fields: possible");
  assert.strictEqual(gc().staleOutlook(prev, both, roles, { [TERM]: FP("f") }).carry, "none", "moved term fields: none");
  assert.strictEqual(gc().staleOutlook(prev, ["artifact", "glossary", "rules"], roles, { [TERM]: FP("e") }).carry, "none",
    "with the rules too: none");
  assert.strictEqual(gc().staleOutlook(prev, ["intent_rows"], roles, { [TERM]: FP("e") }).carry, "none", "intent_rows: none");
});
caseEnd();
