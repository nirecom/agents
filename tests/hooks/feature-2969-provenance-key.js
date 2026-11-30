"use strict";
// Tests: hooks/workflow-state/glossary-check/record.js, hooks/workflow-state/glossary-check/grant-carry.js
// Tags: TL1, hooks, workflow-state, glossary, glossary-check, grant-carry, provenance, translation, scope:issue-specific
// #2969: a basis-less provenance grant is keyed [term, operation, category, reason, definition]
// (definition null for fields-mismatch / fields-unrecorded) and CARRY_ROLES.provenance takes
// definition_match; contract: the #2969 detail plan, Step 2.
// # TL3 gap
// The update-docs UD-4 flow where the main conversation really translates the definitions is not
// run; the record contract is fixed in-process here and through the CLI in the TL2 siblings.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const GC_DIR = path.resolve(__dirname, "..", "..", "hooks/workflow-state/glossary-check");
const record = () => require(path.join(GC_DIR, "record.js"));
const gc = () => require(path.join(GC_DIR, "grant-carry.js"));

const FP = (c) => c.repeat(64);
const SKIP = { ops: FP("1"), intent_rows: FP("2"), rules: FP("3"), definition_match: "skip" };
const COMPARE = { ops: FP("1"), intent_rows: FP("2"), rules: FP("3") };
const opsMoved = (inputs) => Object.assign({}, inputs, { ops: FP("4") });
const entry = (term, operation, reason, definition, fieldsChanged) => ({ term, norm: term.toLowerCase(), operation,
  category: "user", reason, definition, fields_changed: fieldsChanged });
const grantOf = (e, extra) => Object.assign({ norm: e.norm, operation: e.operation, category: e.category,
  fingerprint: FP("a"), reason: "fixture grant" }, extra || {});

// rerecord(prevInputs, prevEntry, nextInputs, nextEntry, grant) -> the new record value.
function rerecord(prevInputs, prevEntry, nextInputs, nextEntry, grant) {
  const prev = { v: 1, fingerprint: FP("a"), inputs: prevInputs, session_source: "arg",
    blocked: [], unmatched: [prevEntry], grants: [grant] };
  const fpResult = { fingerprint: FP("b"), inputs: nextInputs };
  return record().provenanceRecordEvents(prev, fpResult, "arg", [nextEntry])[0].value;
}
const carried = (v, what) => {
  assert.strictEqual(v.grants.length, 1, `${what}: grant carried (${JSON.stringify(v)})`);
  assert.strictEqual(v.grants[0].fingerprint, FP("b"), `${what}: grant moved to the new fingerprint`);
  assert.deepStrictEqual(v.blocked, [], `${what}: nothing blocked`);
};
const lapsed = (v, cause, what) => {
  assert.deepStrictEqual(v.grants, [], `${what}: no grant left (${JSON.stringify(v)})`);
  assert.strictEqual(v.blocked.length, 1, `${what}: the entry is blocked again`);
  const e = (v.expired_grants || [])[0];
  assert.ok(e, `${what}: an expired_grants entry`);
  assert.strictEqual(e.cause, cause, `${what}: expiry cause`);
};

caseBegin("CARRY_ROLES.provenance takes the definition_match input; check roles unchanged", "hooks/workflow-state/glossary-check/grant-carry.js");
test("CARRY_ROLES.provenance takes the definition_match input; check roles unchanged", () => {
  assert.deepStrictEqual([...gc().CARRY_ROLES.provenance].sort(), ["definition_match", "ops", "rules"]);
  assert.deepStrictEqual([...gc().CARRY_ROLES.check], ["artifact", "rules"]);
});
caseEnd();

caseBegin("skip: a fields-mismatch grant survives a re-translated Definition", "hooks/workflow-state/glossary-check/record.js");
test("skip: a fields-mismatch grant survives a re-translated Definition", () => {
  for (const reason of ["fields-mismatch", "fields-unrecorded"]) {
    const was = entry("alpha", "redefine", reason, "First wording.", true);
    const now = entry("alpha", "redefine", reason, "Second wording.", true);
    carried(rerecord(SKIP, was, opsMoved(SKIP), now, grantOf(was)), reason);
  }
});
caseEnd();

caseBegin("same language: a definition-keyed grant lapses on a wording edit (cause variants)", "hooks/workflow-state/glossary-check/record.js");
test("same language: a definition-keyed grant lapses on a wording edit (cause variants)", () => {
  for (const [op, reason] of [["redefine", "definition-mismatch"], ["add", "not-in-intent"], ["add", "category-mismatch"]]) {
    const was = entry("alpha", op, reason, "First wording.", true);
    const now = entry("alpha", op, reason, "Second wording.", true);
    lapsed(rerecord(COMPARE, was, opsMoved(COMPARE), now, grantOf(was)), "variants", `${op}/${reason}`);
    carried(rerecord(COMPARE, was, opsMoved(COMPARE), Object.assign({}, was), grantOf(was)), `${op}/${reason} unchanged wording`);
  }
});
caseEnd();

caseBegin("skip -> compare: a fields-mismatch grant lapses per entry, an unchanged entry carries", "hooks/workflow-state/glossary-check/record.js");
test("skip -> compare: a fields-mismatch grant lapses per entry, an unchanged entry carries", () => {
  const was = entry("alpha", "redefine", "fields-mismatch", "Translated wording.", true);
  const now = entry("alpha", "redefine", "definition-mismatch", "Translated wording.", true);
  lapsed(rerecord(SKIP, was, COMPARE, now, grantOf(was)), "variants", "fields -> definition-mismatch");
  const add = entry("beta", "add", "not-in-intent", "A word.", true);
  carried(rerecord(SKIP, add, COMPARE, Object.assign({}, add), grantOf(add)), "not-in-intent across skip -> compare");
  carried(rerecord(COMPARE, add, SKIP, Object.assign({}, add), grantOf(add)), "not-in-intent across compare -> skip");
});
caseEnd();

caseBegin("a basis grant (#2962) still survives a Definition edit", "hooks/workflow-state/glossary-check/record.js");
test("a basis grant (#2962) still survives a Definition edit", () => {
  const was = entry("alpha", "redefine", "definition-mismatch", "First wording.", false);
  const now = entry("alpha", "redefine", "definition-mismatch", "Second wording.", false);
  const g = grantOf(was, { basis: "definition-only" });
  carried(rerecord(COMPARE, was, opsMoved(COMPARE), now, g), "compare");
  carried(rerecord(SKIP, was, opsMoved(SKIP), now, g), "skip");
  const fieldsMoved = entry("alpha", "redefine", "definition-mismatch", "Second wording.", true);
  lapsed(rerecord(COMPARE, was, opsMoved(COMPARE), fieldsMoved, g), "variants", "a basis grant whose fields started to change");
});
caseEnd();

caseBegin("a change outside the carry roles still lapses every provenance grant (cause inputs)", "hooks/workflow-state/glossary-check/record.js");
test("a change outside the carry roles still lapses every provenance grant (cause inputs)", () => {
  const was = entry("alpha", "redefine", "fields-mismatch", "Translated wording.", true);
  const moved = Object.assign({}, SKIP, { intent_rows: FP("5") });
  lapsed(rerecord(SKIP, was, moved, Object.assign({}, was), grantOf(was)), "inputs", "intent_rows changed");
});
caseEnd();

caseBegin("provenance keys with a __proto__ / constructor term stay per term", "hooks/workflow-state/glossary-check/record.js");
test("provenance keys with a __proto__ / constructor term stay per term", () => {
  for (const term of ["__proto__", "constructor"]) {
    const was = entry(term, "redefine", "fields-mismatch", "First wording.", true);
    const now = entry(term, "redefine", "fields-mismatch", "Second wording.", true);
    carried(rerecord(SKIP, was, opsMoved(SKIP), now, grantOf(was)), `${term} skip`);
    const dm = entry(term, "redefine", "definition-mismatch", "First wording.", true);
    lapsed(rerecord(COMPARE, dm, opsMoved(COMPARE), Object.assign({}, dm, { definition: "Second wording." }), grantOf(dm)),
      "variants", `${term} compare`);
  }
});
caseEnd();
