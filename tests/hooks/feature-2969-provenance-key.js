"use strict";
// Tests: hooks/workflow-state/glossary-check/record.js
// Tags: TL1, hooks, workflow-state, glossary, glossary-check, provenance, translation, scope:issue-specific
// The glossary_provenance record (#2969, #3314): every unmatched operation is blocked, whatever
// the previous record holds. The grants an older state still carries are neither read nor an
// error, and the inputs (definition_match included) are recorded as given. Regression cases (pass
// before #3314): "a first record blocks ..." and "no unmatched operation ...".
// # TL3 gap
// The update-docs UD-4 flow where the main conversation really translates the definitions is not
// run; the record contract is fixed in-process here and through the CLI in the TL2 siblings.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const GC_DIR = path.resolve(__dirname, "..", "..", "hooks/workflow-state/glossary-check");
const record = () => require(path.join(GC_DIR, "record.js"));

const FP = (c) => c.repeat(64);
const SKIP = { ops: FP("1"), intent_rows: FP("2"), rules: FP("3"), definition_match: "skip" };
const COMPARE = { ops: FP("1"), intent_rows: FP("2"), rules: FP("3") };
const opsMoved = (inputs) => Object.assign({}, inputs, { ops: FP("4") });
const entry = (term, operation, reason, definition, fieldsChanged) => ({ term, norm: term.toLowerCase(), operation,
  category: "user", reason, definition, fields_changed: fieldsChanged });
const grantOf = (e, extra) => Object.assign({ norm: e.norm, operation: e.operation, category: e.category,
  fingerprint: FP("a"), reason: "fixture grant" }, extra || {});

// rerecord(prev, fingerprint, inputs, entries) -> the new record value.
function rerecord(prev, fingerprint, inputs, entries) {
  return record().provenanceRecordEvents(prev, { fingerprint, inputs }, "arg", entries)[0].value;
}
// oldState(inputs, entries, grants) — a record as written before #3314, its grants included.
const oldState = (inputs, entries, grants) => ({ v: 1, fingerprint: FP("a"), inputs, session_source: "arg",
  blocked: [], unmatched: entries, grants, expired_grants: [{ norm: "gone", cause: "inputs", fingerprint: FP("9") }] });
const terms = (list) => (list || []).map((e) => `${e.term}/${e.operation}/${e.reason}`);
function allBlocked(v, entries, what) {
  assert.deepStrictEqual(terms(v.blocked), terms(entries), `${what}: blocked (${JSON.stringify(v)})`);
  assert.deepStrictEqual(terms(v.unmatched), terms(entries), `${what}: unmatched`);
}

caseBegin("a first record blocks every unmatched operation and keeps its inputs", "hooks/workflow-state/glossary-check/record.js");
test("a first record blocks every unmatched operation and keeps its inputs", () => {
  const entries = [entry("alpha", "redefine", "definition-mismatch", "A wording.", false), entry("beta", "add", "not-in-intent", "A word.", true)];
  for (const [label, inputs] of [["compare", COMPARE], ["skip", SKIP]]) {
    const v = rerecord(null, FP("b"), inputs, entries);
    allBlocked(v, entries, label);
    assert.strictEqual(v.fingerprint, FP("b"), `${label}: fingerprint`);
    assert.deepStrictEqual(v.inputs, inputs, `${label}: inputs`);
  }
});
caseEnd();

caseBegin("an older state's grants on the same fingerprint cover nothing", "hooks/workflow-state/glossary-check/record.js");
test("an older state's grants on the same fingerprint cover nothing", () => {
  for (const [reason, fieldsChanged, extra] of [["not-in-intent", true, {}], ["fields-mismatch", true, {}],
    ["definition-mismatch", false, { basis: "definition-only" }]]) {
    const e = entry("alpha", "redefine", reason, "A wording.", fieldsChanged);
    allBlocked(rerecord(oldState(COMPARE, [e], [grantOf(e, extra)]), FP("a"), COMPARE, [e]), [e], reason);
  }
});
caseEnd();

caseBegin("an older state's grants are not carried to a new fingerprint", "hooks/workflow-state/glossary-check/record.js");
test("an older state's grants are not carried to a new fingerprint", () => {
  const e = entry("alpha", "redefine", "fields-mismatch", "First wording.", true);
  const later = entry("alpha", "redefine", "fields-mismatch", "Second wording.", true);
  for (const [label, was, now] of [["compare", COMPARE, opsMoved(COMPARE)], ["skip", SKIP, opsMoved(SKIP)], ["skip to compare", SKIP, COMPARE]]) {
    const prev = oldState(was, [e], [grantOf(e), grantOf(e, { basis: "definition-only" })]);
    allBlocked(rerecord(prev, FP("b"), now, [e]), [e], label);
    allBlocked(rerecord(prev, FP("b"), now, [later]), [later], `${label}, reworded`);
  }
});
caseEnd();

caseBegin("no unmatched operation leaves nothing blocked", "hooks/workflow-state/glossary-check/record.js");
test("no unmatched operation leaves nothing blocked", () => {
  const e = entry("alpha", "add", "not-in-intent", "A wording.", true);
  allBlocked(rerecord(oldState(COMPARE, [e], []), FP("b"), opsMoved(COMPARE), []), [], "resolved");
});
caseEnd();

caseBegin("a __proto__ / constructor term is blocked like any other", "hooks/workflow-state/glossary-check/record.js");
test("a __proto__ / constructor term is blocked like any other", () => {
  const entries = ["__proto__", "constructor", "beta"].map((t) => entry(t, "add", "not-in-intent", "A word.", true));
  allBlocked(rerecord(oldState(COMPARE, entries, entries.map((e) => grantOf(e))), FP("b"), opsMoved(COMPARE), entries), entries, "prototype names");
});
caseEnd();
