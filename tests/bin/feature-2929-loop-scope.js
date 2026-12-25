"use strict";
// Tests: bin/lib/review-baseline/scope.js
// Tags: TL1, scope:issue-specific, issue-2929, review-baseline, codex-review-loop, delta-review, extra-delta, pure-function
// #2929 Step 4: decideLoopScope is the pure scope decision behind bl_derive_scope. Assumed interface:
// decideLoopScope({recorded, versionRun, changed, rows, reentry, openAt}) -> {scope}, scope one of full | delta |
// unchanged | extra-delta | extra-exhausted; rows are the format's round-record rows (any schema).
// versionRun is the run that recorded the version. A record without that run's row is inconsistent (the
// loop's exit 11): it returns {error, exit: 11}.
// TL3 gap (what this test does NOT catch):
// - bl_derive_scope wiring the decision into the real loop (tests/bin/feature-2929-run-loop-delta.sh)
// - a live codex review reading the chosen scope's input
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const SCOPE = path.join(__dirname, "..", "..", "bin", "lib", "review-baseline", "scope.js");
const decide = (input) => require(SCOPE).decideLoopScope(input);
const AT = "2026-01-02T00:00:00.000Z";
// row(reentry, round, exit, scope) — one round-record row; scope undefined is a pre-v3 row.
function row(reentry, round, exit, scope) {
  const r = { schema_version: scope === undefined ? 2 : 3, format: "detail-plan", reentry, reentry_cause: reentry ? "reset" : "",
    round, exit, verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", source: "codex", run_id: `a${reentry}${round}`, at: AT };
  if (scope !== undefined) r.scope = scope;
  return r;
}
const legacyV1 = (cycle, rowNo, exit) => ({ schema_version: 1, format: "detail-plan", loop_cycle: cycle, row_no: rowNo,
  counter_round: rowNo, exit, verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", source: "codex", run_id: `b${cycle}${rowNo}`, at: AT });
// base(o) — by default the version was recorded by the run of the last row, as the loop leaves it.
function base(o) {
  const last = (o.rows || []).slice(-1)[0];
  return Object.assign({ recorded: true, versionRun: last ? last.run_id : "a01", changed: true, rows: [], reentry: 0, openAt: null }, o);
}
const scopeOf = (o) => decide(base(o)).scope;

caseBegin("no-record-is-full", "bin/lib/review-baseline/scope.js");
test("no record is a full review, with or without rows and changes", () => {
  assert.strictEqual(typeof require(SCOPE).decideLoopScope, "function", "scope.js exports decideLoopScope");
  for (const rows of [[], [row(0, 1, 1, "full")], [row(0, 1, 0, "full")]]) {
    for (const changed of [true, false]) {
      assert.strictEqual(scopeOf({ recorded: false, changed, rows }), "full", `rows=${rows.length} changed=${changed}`);
    }
  }
});
caseEnd();

caseBegin("record-without-change-is-unchanged", "bin/lib/review-baseline/scope.js");
test("a record with no change since it is unchanged, whatever the last exit", () => {
  for (const exit of [0, 1, 2, 6]) {
    assert.strictEqual(scopeOf({ changed: false, rows: [row(0, 1, exit, "full")] }), "unchanged", `last exit ${exit}`);
  }
  assert.strictEqual(scopeOf({ changed: false, rows: [row(0, 1, 0, "full"), row(0, 2, 0, "extra-delta")] }), "unchanged",
    "an unchanged input after a used extra slot is still unchanged, not extra-exhausted");
});
test("a record with no row at all is inconsistent: never unchanged", () => {
  // Loaded outside the try: a missing module must fail the case, not read as the expected error.
  const { decideLoopScope } = require(SCOPE);
  assert.strictEqual(typeof decideLoopScope, "function");
  let r;
  try {
    r = decideLoopScope(base({ changed: false, rows: [] }));
  } catch (e) {
    r = { error: e.message };
  }
  assert.ok(r && (r.error || r.exit === 11), `inconsistent record surfaces as an error (got ${JSON.stringify(r)})`);
  assert.notStrictEqual(r.scope, "unchanged");
});
caseEnd();

caseBegin("record-whose-run-has-no-row-is-exit-11", "bin/lib/review-baseline/scope.js");
test("an approved row never answers for a version its run did not record", () => {
  const approved = [row(0, 1, 1, "full"), row(0, 2, 0, "delta")];
  const { run_id: _dropped, ...noRunRow } = row(0, 1, 0, "full");
  const CASES = [
    { name: "a record written before versions carried a run", versionRun: null, rows: approved },
    { name: "a record read with no run field", versionRun: undefined, rows: approved },
    { name: "a run whose row was lost", versionRun: "f00", rows: approved },
    { name: "neither the record nor the row has a run", versionRun: undefined, rows: [noRunRow] },
  ];
  for (const { name, versionRun, rows } of CASES) {
    for (const changed of [false, true]) {
      const d = decide(base({ versionRun, rows, changed }));
      assert.deepStrictEqual([d.scope, d.exit, typeof d.error], [undefined, 11, "string"], `${name}, changed=${changed}`);
    }
  }
  assert.strictEqual(scopeOf({ versionRun: "a01", changed: false, rows: approved }), "unchanged",
    "control: the run of an earlier row still has its row");
});
caseEnd();

caseBegin("record-with-change-is-delta","bin/lib/review-baseline/scope.js");
test("a change after a non-approved last row of the reentry is a delta review", () => {
  for (const exit of [1, 2, 6]) {
    assert.strictEqual(scopeOf({ rows: [row(0, 1, exit, "full")] }), "delta", `last exit ${exit}`);
  }
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 1, "full"), row(0, 2, 1, "delta")] }), "delta");
});
test("a record with a change but no row in the current reentry is a delta review", () => {
  assert.strictEqual(scopeOf({ reentry: 1, rows: [row(0, 1, 0, "full")] }), "delta",
    "the approved row belongs to reentry 0; reentry 1 has no approved last row");
});
caseEnd();

caseBegin("approved-then-changed-is-extra-delta", "bin/lib/review-baseline/scope.js");
test("exit 0 as the reentry's last row, a change, and an unused extra slot is extra-delta", () => {
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 1, "full"), row(0, 2, 0, "delta")] }), "extra-delta");
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 0, "full")] }), "extra-delta");
});
test("an extra slot used in an earlier reentry does not count in the current one", () => {
  const rows = [row(0, 1, 0, "full"), row(0, 2, 0, "extra-delta"), row(1, 1, 0, "delta")];
  assert.strictEqual(scopeOf({ reentry: 1, rows }), "extra-delta");
});
caseEnd();

caseBegin("used-extra-slot-is-extra-exhausted", "bin/lib/review-baseline/scope.js");
test("a change after the reentry's extra slot was spent is extra-exhausted", () => {
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 0, "full"), row(0, 2, 0, "extra-delta")] }), "extra-exhausted",
    "an approved extra-delta round leaves no slot for the next change");
  const rows = [row(0, 1, 0, "full"), row(0, 2, 0, "extra-delta"), row(0, 3, 0, "delta")];
  assert.strictEqual(scopeOf({ rows }), "extra-exhausted", "a used slot stays used for the rest of the reentry");
});
caseEnd();

caseBegin("legacy-rows-are-cap-rounds", "bin/lib/review-baseline/scope.js");
test("legacy and scopeless rows are cap rounds, never an extra-delta round", () => {
  assert.strictEqual(scopeOf({ rows: [legacyV1(1, 1, 1), legacyV1(1, 2, 0)] }), "extra-delta",
    "a v1 legacy approved row leaves the extra slot unused");
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 1), row(0, 2, 0)] }), "extra-delta",
    "a v2 row without scope leaves the extra slot unused");
  assert.strictEqual(scopeOf({ rows: [row(0, 1, 1)] }), "delta", "a scopeless non-approved last row is a delta");
});
caseEnd();

// Step 19-2: roundBudgetLeft({rows, reentry, openAt}) -> boolean; the cap is read from the rows' `cap`.
// at(row, time) moves a row; capped(...) is a row written with the loop's --cap.
const capped = (reentry, round, exit, scope, cap) => Object.assign(row(reentry, round, exit, scope), { cap });
const at = (r, time) => Object.assign(r, { at: time });
const OLD_AT = "2026-01-01T00:00:00.000Z";
const OPEN_AT = "2026-01-01T12:00:00.000Z";

caseBegin("round-budget-left-table", "bin/lib/review-baseline/scope.js");
const BUDGET_CASES = [
  { name: "no row at all", rows: [], want: true },
  { name: "one round under a cap of 3", rows: [capped(0, 1, 1, "full", 3)], want: true },
  { name: "one round short of the cap", rows: [capped(0, 1, 1, "full", 3), capped(0, 2, 2, "delta", 3)], want: true },
  { name: "exactly at the cap", rows: [capped(0, 1, 1, "full", 2), capped(0, 2, 1, "delta", 2)], want: false },
  { name: "past the cap", rows: [capped(0, 1, 1, "full", 2), capped(0, 2, 1, "delta", 2), capped(0, 3, 1, "delta", 2)], want: false },
  { name: "a cap of 1 is spent by one round", rows: [capped(0, 1, 6, "full", 1)], want: false },
  { name: "approved under the cap leaves the extra slot", rows: [capped(0, 1, 0, "full", 3)], want: true },
  { name: "approved at the cap still leaves the extra slot", rows: [capped(0, 1, 1, "full", 2), capped(0, 2, 0, "delta", 2)], want: true },
  { name: "the extra slot spent without approval", rows: [capped(0, 1, 0, "full", 3), capped(0, 2, 2, "extra-delta", 3)], want: false },
  { name: "the extra slot spent and approved", rows: [capped(0, 1, 0, "full", 3), capped(0, 2, 0, "extra-delta", 3)], want: false },
  { name: "a used extra slot stays used after a later round", rows: [capped(0, 1, 0, "full", 5), capped(0, 2, 0, "extra-delta", 5), capped(0, 3, 0, "delta", 5)], want: false },
  { name: "only v2 rows without a cap", rows: [row(0, 1, 1)], want: false },
  { name: "only v3 rows without a cap", rows: [row(0, 1, 1, "full")], want: false },
  { name: "only v1 rows", rows: [legacyV1(1, 1, 1)], want: false },
  { name: "an old row counts once a later row carries the cap, below it", rows: [row(0, 1, 1), capped(0, 2, 1, "delta", 3)], want: true },
  { name: "an old row counts once a later row carries the cap, at it", rows: [row(0, 1, 1), capped(0, 2, 1, "delta", 2)], want: false },
  { name: "rows of another reentry do not spend this one", reentry: 1, rows: [capped(0, 1, 1, "full", 1)], want: true },
  { name: "another reentry's extra slot is not this one's", reentry: 1, rows: [capped(0, 1, 0, "extra-delta", 3), capped(1, 1, 1, "full", 3)], want: true },
  { name: "this reentry at its cap, another one empty", reentry: 1, rows: [capped(0, 1, 0, "full", 1), capped(1, 1, 1, "full", 1)], want: false },
  { name: "rows before the window do not spend it", openAt: OPEN_AT, rows: [at(capped(0, 1, 1, "full", 1), OLD_AT)], want: true },
  { name: "an extra slot spent before the window is unspent in it", openAt: OPEN_AT, rows: [at(capped(0, 1, 0, "extra-delta", 3), OLD_AT), capped(0, 2, 1, "full", 3)], want: true },
  { name: "rows inside the window spend it", openAt: OPEN_AT, rows: [capped(0, 1, 1, "full", 1)], want: false },
];
test("roundBudgetLeft reads the rows of the current reentry and window", () => {
  const { roundBudgetLeft } = require(SCOPE);
  assert.strictEqual(typeof roundBudgetLeft, "function", "scope.js exports roundBudgetLeft");
  for (const { name, rows, reentry, openAt, want } of BUDGET_CASES) {
    assert.strictEqual(roundBudgetLeft({ rows, reentry: reentry || 0, openAt: openAt || null }), want, name);
  }
});
caseEnd();
