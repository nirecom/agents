"use strict";
// Tests: hooks/workflow-gate/review-scope-delta.js
// Tags: workflow, gate, review-tests, scope-delta, unchanged, pure-function, TL1, scope:issue-specific, issue-3143, issue-3193, issue-2929, deleted-test
// #2327 / #3143: decideReviewScope(recorded, current). The review scope holds staged tests only
// (implementation paths are not reviewed by /review-tests). Only v3 records are valid (#3193).
// #2929: detail-changed, large-change and LARGE_CHANGE_REVIEW_RATIO are gone. An empty change set
// (a detail-only change included) is scope unchanged / reason no-change with nothing to review;
// any tests change is a delta (tests-only), whatever its share of the staged tests.
// #3193 D1: a "-" value (no index entry: a deleted test) is absent for the change set, never reviewed
// or listed in the inventory, and listed in deleted, in full scope too.
// The module is required inside each test, so a missing module or export fails every case.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");
const { seedManifest } = require("../lib/review-scope-fixture");

const DELTA = path.join(__dirname, "..", "..", "hooks", "workflow-gate", "review-scope-delta.js");
const mod = () => require(DELTA);
const drs = (recorded, current) => mod().decideReviewScope(recorded, current);
const D0 = "0123456789abcdef";
const D1 = "fedcba9876543210";
const rec = (files, detail = "none") => seedManifest(files, detail);
const cur = (files, detail = "none") => ({ ok: true, files, detail });

// Staged test files a..n with fixed OIDs; `changed` names get a new OID in `after`.
function tests(names, changed) {
  const before = {};
  const after = {};
  for (const n of names) {
    before[`tests/${n}.sh`] = `${n}-old`;
    after[`tests/${n}.sh`] = (changed || []).includes(n) ? `${n}-new` : `${n}-old`;
  }
  return { before, after };
}
const T = (n) => `tests/${n}.sh`;
const IMPL = "hooks/impl.js";

function assertFull(r, reason, review) {
  assert.strictEqual(r.scope, "full", JSON.stringify(r));
  assert.strictEqual(r.reason, reason, JSON.stringify(r));
  assert.deepStrictEqual(r.review, review);
  assert.deepStrictEqual(r.inventory, []);
  assert.deepStrictEqual(r.deleted, []);
}

// unchanged / no-change: nothing to review. Inventory and deleted are left to the implementation.
function assertUnchanged(r) {
  assert.strictEqual(r.scope, "unchanged", JSON.stringify(r));
  assert.strictEqual(r.reason, "no-change", JSON.stringify(r));
  assert.deepStrictEqual(r.review, [], JSON.stringify(r));
}

function assertDelta(r, review) {
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only", JSON.stringify(r));
  assert.deepStrictEqual(r.review, review);
}

caseBegin("detail-change-is-not-a-scope-reason", "hooks/workflow-gate/review-scope-delta.js");
test("a changed detail hash with unchanged tests is unchanged / no-change", () => {
  const t = tests(["a", "b", "c"]);
  assertUnchanged(drs(rec(t.before, D0), cur(t.after, D1)));
});
test("detail none -> hash and hash -> none with unchanged tests are unchanged too", () => {
  const t = tests(["a", "b"]);
  assertUnchanged(drs(rec(t.before, "none"), cur(t.after, D0)));
  assertUnchanged(drs(rec(t.before, D0), cur(t.after, "none")));
});
test("a detail change next to a small tests change is a delta over the changed test only", () => {
  const t = tests(["a", "b", "c", "d"], ["a"]);
  const r = drs(rec(t.before, D0), cur(t.after, D1));
  assertDelta(r, [T("a")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c"), T("d")]);
});
test("a detail change with 0 staged tests is unchanged", () => {
  assertUnchanged(drs(rec({}, D0), cur({}, D1)));
});
test("an unchanged detail and unchanged tests is unchanged / no-change (no explicit-rereview)", () => {
  const t = tests(["a", "b"]);
  assertUnchanged(drs(rec(t.before, D0), cur(t.after, D0)));
});
caseEnd();

caseBegin("impl-paths-out-of-scope", "hooks/workflow-gate/review-scope-delta.js");
test("an implementation-only change is unchanged (impl is out of scope)", () => {
  const t = tests(["a", "b", "c"]);
  const r = drs(rec({ ...t.before, [IMPL]: "old" }), cur({ ...t.after, [IMPL]: "new" }));
  assertUnchanged(r);
  assert.ok(!r.review.includes(IMPL), JSON.stringify(r));
});
test("a tests change next to an impl change is tests-only; impl is never reviewed or listed", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  const r = drs(rec({ ...t.before, [IMPL]: "old" }), cur({ ...t.after, [IMPL]: "new" }));
  assertDelta(r, [T("a")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c")]);
});
test("the result carries no sources field and no removed reason", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  const t0 = tests(["a", "b"]);
  for (const r of [drs(rec(t.before), cur(t.after)), drs(null, cur(t.after)), drs(rec(t.before, D0), cur(t.after, D1)), drs(rec(t0.before, D0), cur(t0.after, D1))]) {
    assert.ok(!Object.prototype.hasOwnProperty.call(r, "sources"), JSON.stringify(r));
    assert.ok(!["impl-changed", "impl-uncovered", "header-map-unavailable", "detail-changed", "large-change", "explicit-rereview"].includes(r.reason), r.reason);
  }
});
caseEnd();

caseBegin("tests-only-delta", "hooks/workflow-gate/review-scope-delta.js");
test("a tests-only change reviews the changed tests; the rest is inventory", () => {
  const t = tests(["a", "b", "c", "d", "e"], ["d"]);
  const r = drs(rec(t.before, D0), cur({ ...t.after, [T("new")]: "n" }, D0));
  assertDelta(r, [T("d"), T("new")]);
  assert.deepStrictEqual(r.inventory, [T("a"), T("b"), T("c"), T("e")]);
  assert.deepStrictEqual(r.deleted, []);
});
test("a deleted test is listed in deleted, not reviewed", () => {
  const t = tests(["a", "b", "c", "d"], ["a"]);
  const r = drs(rec({ ...t.before, [T("gone")]: "g" }), cur(t.after));
  assertDelta(r, [T("a")]);
  assert.deepStrictEqual(r.deleted, [T("gone")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c"), T("d")]);
});
caseEnd();

caseBegin("no-large-change-threshold", "hooks/workflow-gate/review-scope-delta.js");
test("LARGE_CHANGE_REVIEW_RATIO is no longer exported", () => {
  assert.strictEqual(mod().LARGE_CHANGE_REVIEW_RATIO, undefined);
});
test("2/4, 3/5 and 1/1 changed tests are all deltas (no large-change fallback to full)", () => {
  const t4 = tests(["a", "b", "c", "d"], ["a", "b"]);
  assertDelta(drs(rec(t4.before), cur(t4.after)), [T("a"), T("b")]);
  const t5 = tests(["a", "b", "c", "d", "e"], ["a", "b", "c"]);
  const r5 = drs(rec(t5.before), cur(t5.after));
  assertDelta(r5, [T("a"), T("b"), T("c")]);
  assert.deepStrictEqual(r5.inventory, [T("d"), T("e")]);
  const t1 = tests(["a"], ["a"]);
  const r1 = drs(rec(t1.before), cur(t1.after));
  assertDelta(r1, [T("a")]);
  assert.deepStrictEqual(r1.inventory, []);
});
caseEnd();

caseBegin("record-validity-and-excluded-paths", "hooks/workflow-gate/review-scope-delta.js");
test("no record and a v1 record are both no-record", () => {
  const files = { [T("a")]: "a" };
  assertFull(drs(null, cur(files)), "no-record", [T("a")]);
  assertFull(drs({ v: 1, files }, cur(files)), "no-record", [T("a")]);
});
test("a v2 record (no head) is no-record; the same content as v3 is not (#3193 D1)", () => {
  const files = { [T("a")]: "a" };
  assertFull(drs({ v: 2, files, detail: "none" }, cur(files)), "no-record", [T("a")]);
  assert.strictEqual(drs(rec(files), cur(files)).reason, "no-change", "control: the v3 record is valid");
});
test("changes to excluded paths (docs/, CHANGELOG.md) are not changes", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  const r = drs(rec({ ...t.before, "docs/guide.md": "d1", "CHANGELOG.md": "c1" }),
    cur({ ...t.after, "docs/guide.md": "d2", "CHANGELOG.md": "c2" }));
  assertDelta(r, [T("a")]);
});
caseEnd();

caseBegin("deleted-marker-change-set", "hooks/workflow-gate/review-scope-delta.js");
test("changeSet: a recorded oid against \"-\" or no entry is deleted", () => {
  for (const current of [{ [T("x")]: "-" }, {}]) {
    assert.deepStrictEqual(mod().changeSet({ [T("x")]: "x-old" }, current), { added: [], modified: [], deleted: [T("x")] }, JSON.stringify(current));
  }
});
test("changeSet: a recorded \"-\" against \"-\" or no entry is no change", () => {
  for (const current of [{ [T("x")]: "-" }, {}]) {
    assert.deepStrictEqual(mod().changeSet({ [T("x")]: "-" }, current), { added: [], modified: [], deleted: [] }, JSON.stringify(current));
  }
});
test("changeSet: a current oid against a recorded \"-\" or no entry is added, never modified", () => {
  for (const recorded of [{ [T("x")]: "-" }, {}]) {
    assert.deepStrictEqual(mod().changeSet(recorded, { [T("x")]: "x-new" }), { added: [T("x")], modified: [], deleted: [] }, JSON.stringify(recorded));
  }
});
caseEnd();

caseBegin("deleted-marker-decide-review-scope", "hooks/workflow-gate/review-scope-delta.js");
test("delta: a test now \"-\" is in deleted only, never in review or inventory", () => {
  const t = tests(["a", "b", "c", "d"], ["a"]);
  const r = drs(rec({ ...t.before, [T("gone")]: "g" }), cur({ ...t.after, [T("gone")]: "-" }));
  assertDelta(r, [T("a")]);
  assert.deepStrictEqual(r.deleted, [T("gone")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c"), T("d")]);
});
test("a \"-\" on both sides is no change: the rest unchanged is unchanged / no-change", () => {
  const t = tests(["a", "b"]);
  const r = drs(rec({ ...t.before, [T("gone")]: "-" }), cur({ ...t.after, [T("gone")]: "-" }));
  assertUnchanged(r);
  assert.ok(!(r.inventory || []).includes(T("gone")), "a \"-\" path is never inventory");
});
test("full scope (no-record): the current \"-\" paths go to deleted, never to review", () => {
  const t = tests(["a", "b"]);
  const curFiles = { ...t.after, [T("gone")]: "-", [T("gone2")]: "-" };
  for (const [label, recorded] of [["no record", null], ["v2 record", { v: 2, files: t.before, detail: "none" }]]) {
    const r = drs(recorded, cur(curFiles, "none"));
    assert.strictEqual(r.scope, "full", `${label}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.reason, "no-record", label);
    assert.deepStrictEqual(r.review, [T("a"), T("b")], label);
    assert.deepStrictEqual(r.inventory, [], label);
    assert.deepStrictEqual(r.deleted, [T("gone"), T("gone2")], label);
  }
});
test("only \"-\" paths staged with no record: full no-record with an empty review", () => {
  const r = drs(null, cur({ [T("gone")]: "-" }));
  assert.strictEqual(r.scope, "full", JSON.stringify(r));
  assert.deepStrictEqual(r.review, []);
  assert.deepStrictEqual(r.deleted, [T("gone")]);
});
test("many \"-\" paths next to a 2/3 tests change stay a delta over the changed tests", () => {
  const t = tests(["a", "b", "c"], ["a", "b"]);
  const dashes = {};
  for (const n of ["d1", "d2", "d3", "d4", "d5", "d6"]) dashes[T(n)] = "-";
  const r = drs(rec({ ...t.before, ...dashes }), cur({ ...t.after, ...dashes }));
  assertDelta(r, [T("a"), T("b")]);
  assert.deepStrictEqual(r.inventory, [T("c")]);
});
caseEnd();

// #2929 Step 19-5: current.dropped = the paths of the pending test-review Dropped record ([] when none).
const withDropped = (files, dropped) => Object.assign(cur(files), { dropped });

caseBegin("dropped-paths-stay-in-the-delta", "hooks/workflow-gate/review-scope-delta.js");
test("an unchanged manifest with Dropped paths is a dropped-pending delta over exactly those paths", () => {
  const t = tests(["a", "b", "c"]);
  const r = drs(rec(t.before), withDropped(t.after, [T("b")]));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "dropped-pending", JSON.stringify(r));
  assert.deepStrictEqual(r.review, [T("b")]);
  assert.deepStrictEqual(r.inventory, [T("a"), T("c")], "a dropped path is reviewed, not listed as unchanged");
});
test("Dropped paths join the changed tests once each", () => {
  const t = tests(["a", "b", "c", "d"], ["c"]);
  const r = drs(rec(t.before), withDropped(t.after, [T("a"), T("c")]));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.deepStrictEqual([...r.review].sort(), [T("a"), T("c")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("d")]);
});
test("a Dropped path that is not in files, or is \"-\", never enters review", () => {
  const t = tests(["a", "b"]);
  const dash = { [T("gone")]: "-" };
  const recorded = rec({ ...t.before, ...dash });
  const current = { ...t.after, ...dash };
  const unsendable = [T("nowhere"), T("gone")];
  assert.deepStrictEqual(drs(recorded, withDropped(current, unsendable)).review, []);
  assert.deepStrictEqual(drs(recorded, withDropped(current, [...unsendable, T("b")])).review, [T("b")], "control: a staged Dropped path is reviewed");
});
test("no Dropped path keeps the old answers: unchanged, and tests-only for a change", () => {
  const same = tests(["a", "b"]);
  assertUnchanged(drs(rec(same.before), withDropped(same.after, [])));
  assertUnchanged(drs(rec(same.before), cur(same.after)));
  const changed = tests(["a", "b"], ["a"]);
  assertDelta(drs(rec(changed.before), withDropped(changed.after, [])), [T("a")]);
});
caseEnd();
