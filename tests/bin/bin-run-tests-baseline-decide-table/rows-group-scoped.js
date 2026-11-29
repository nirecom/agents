"use strict";
// Tests: bin/lib/run-tests-baseline-decide.js, bin/lib/run-tests-baseline-decide/evaluate.js
// Tags: TL1, bin, run-tests-baseline, decide, table-driven, helpers, scope:common
// Private cases of tests/bin/bin-run-tests-baseline-decide-table.js: evaluateGroups(input, groups) (#3071 C1-4).
// Group-scoped evaluation: null on zero matching rows, throw on two or more, and an input may leave out
// only the top-level keys the named groups never read (derived from the rows' when, not listed by hand).
// Provisional contract: the dispatch export returns { rowId, output, fieldRead } like evaluate, or null.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");

const GROUPS = ["i", "ii", "iii", "iv"];
const ROWS_JS = path.join(S.ROOT, "bin", "lib", "run-tests-baseline-decide", "rows.js");

// readKeys(group) — the top-level input keys the group's rows read (feature "a.b" reads key "a").
function readKeys(group) {
  const keys = new Set();
  for (const r of S.D().DECIDE_ROWS.filter((x) => x.group === group)) {
    for (const conj of r.when.anyOf) for (const f of Object.keys(conj)) keys.add(f.split(".")[0]);
  }
  return keys;
}
const pick = (input, keys) => Object.fromEntries(Object.entries(input).filter(([k]) => keys.has(k)));
const sample = (n) => Array.from(S.D().enumerateDecideInputDomain()).filter((_, i) => i % n === 0);

caseBegin("DT-group-scoped-composes-to-whole-table", "bin/lib/run-tests-baseline-decide/evaluate.js");
test("DT-group-scoped: over the module domain, exactly one group gives a row, it is the whole-table row, and the rest are null", () => {
  const D = S.D();
  assert.equal(typeof D.evaluateGroups, "function", "the dispatch exports evaluateGroups");
  for (const input of D.enumerateDecideInputDomain()) {
    const label = JSON.stringify(input);
    const want = D.explainDecision(input).rowId;
    const hits = [];
    for (const g of GROUPS) {
      const r = D.evaluateGroups(input, [g]);
      if (r === null) continue;
      hits.push(`${g}:${r.rowId}`);
      assert.deepEqual(r.output, D.decide(input), `${label}: group ${g} renders the same output as decide`);
    }
    if (hits.length !== 1 || hits[0].split(":")[1] !== want) {
      assert.fail(`${label}: group hits [${hits.join(",")}], whole table ${want} (exactly one group must match)`);
    }
    const all = D.evaluateGroups(input, GROUPS);
    assert.equal(all && all.rowId, want, `${label}: all four groups at once give the whole-table row`);
  }
});
caseEnd();

caseBegin("DT-group-scoped-no-two-groups-match", "bin/lib/run-tests-baseline-decide/evaluate.js");
test("DT-group-scoped-disjoint: no input matches rows of two groups at once (checked on the row matcher, not on evaluateGroups)", () => {
  const D = S.D();
  for (const input of D.enumerateDecideInputDomain()) {
    const groups = new Set(D.listMatchingDecideRows(input).map((r) => r.group));
    assert.ok(groups.size <= 1, `${JSON.stringify(input)}: rows of groups ${[...groups].join(",")} match together`);
  }
});
caseEnd();

caseBegin("DT-group-scoped-absent-keys", "bin/lib/run-tests-baseline-decide/evaluate.js");
test("DT-group-scoped-keys: leaving out a key the group never reads is accepted; leaving out a key it reads throws", () => {
  const D = S.D();
  assert.equal(typeof D.evaluateGroups, "function", "the dispatch exports evaluateGroups (else every throws check below is vacuous)");
  for (const g of GROUPS) {
    const keys = readKeys(g);
    assert.ok(keys.size > 0 && keys.has("branchResult"), `group ${g} reads branchResult (read keys: ${[...keys].join(",")})`);
    for (const input of sample(97)) {
      const label = `group ${g} on ${JSON.stringify(input)}`;
      const scoped = pick(input, keys);
      let got;
      assert.doesNotThrow(() => { got = D.evaluateGroups(scoped, [g]); }, `${label}: only the read keys ${[...keys].join(",")}`);
      const full = D.evaluateGroups(input, [g]);
      assert.equal(got === null ? null : got.rowId, full === null ? null : full.rowId, `${label}: the scoped input reads the same row`);
      for (const k of keys) {
        const missing = Object.assign({}, input);
        delete missing[k];
        assert.throws(() => D.evaluateGroups(missing, [g]), Error, `${label}: without the read key ${k}`);
      }
    }
  }
  // Group i is evaluated before the base runs (C4): it never reads baseResult or the case comparison.
  assert.ok(!readKeys("i").has("caseComparison"), "group i does not read caseComparison");
});
caseEnd();

caseBegin("DT-group-scoped-two-rows-throw", "bin/lib/run-tests-baseline-decide.js");
test("DT-group-scoped-overlap: with a row of the group duplicated, evaluateGroups throws instead of picking one", () => {
  const real = require(ROWS_JS);
  const decidePath = require.resolve(S.DECIDE);
  const saved = { rows: require.cache[require.resolve(ROWS_JS)], decide: require.cache[decidePath] };
  try {
    const input = S.IN(S.K.failNormal, S.K.failNormal);
    const id = S.D().explainDecision(input).rowId;
    const row = real.DECIDE_ROWS.find((r) => r.id === id);
    const clone = Object.assign(JSON.parse(JSON.stringify(row)), { id: `${id}-clone` });
    const fake = Object.assign({}, real, { DECIDE_ROWS: Object.freeze([...real.DECIDE_ROWS, clone]) });
    require.cache[require.resolve(ROWS_JS)] = Object.assign(Object.create(Object.getPrototypeOf(saved.rows)), saved.rows, { exports: fake });
    delete require.cache[decidePath];
    const stubbed = require(decidePath);
    assert.equal(typeof stubbed.evaluateGroups, "function", "the dispatch exports evaluateGroups (else the throws check is vacuous)");
    assert.throws(() => stubbed.evaluateGroups(input, [row.group]), Error, `${id} and ${id}-clone both match in group ${row.group}`);
    const other = GROUPS.find((g) => g !== row.group);
    assert.doesNotThrow(() => stubbed.evaluateGroups(input, [other]), `group ${other} holds no duplicate`);
  } finally {
    require.cache[require.resolve(ROWS_JS)] = saved.rows;
    require.cache[decidePath] = saved.decide;
  }
});
caseEnd();
