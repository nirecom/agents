"use strict";
// Tests: hooks/workflow-gate/review-scope-delta.js
// Tags: workflow, gate, review-tests, scope-delta, large-change, detail-changed, pure-function, TL1, scope:issue-specific, issue-3143, issue-3193, deleted-test
// #2327 / #3143: decideReviewScope(recorded, current). The review scope holds staged tests only
// (implementation paths are not reviewed by /review-tests), plus the detail-plan hash. A changed
// detail re-reviews every test (full detail-changed); a tests-only change is a delta unless its
// review set exceeds LARGE_CHANGE_REVIEW_RATIO of the staged tests. Only v3 records are valid (#3193).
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

caseBegin("detail-changed-full", "hooks/workflow-gate/review-scope-delta.js");
test("a changed detail hash re-reviews every staged test (full detail-changed)", () => {
  const t = tests(["a", "b", "c"]);
  assertFull(drs(rec(t.before, D0), cur(t.after, D1)), "detail-changed", [T("a"), T("b"), T("c")]);
});
test("detail none -> hash and hash -> none are detail changes too", () => {
  const t = tests(["a", "b"]);
  assertFull(drs(rec(t.before, "none"), cur(t.after, D0)), "detail-changed", [T("a"), T("b")]);
  assertFull(drs(rec(t.before, D0), cur(t.after, "none")), "detail-changed", [T("a"), T("b")]);
});
test("a detail change outranks a small tests-only delta", () => {
  const t = tests(["a", "b", "c", "d"], ["a"]);
  assertFull(drs(rec(t.before, D0), cur(t.after, D1)), "detail-changed", [T("a"), T("b"), T("c"), T("d")]);
});
test("a detail change with 0 staged tests is full detail-changed with an empty review", () => {
  assertFull(drs(rec({}, D0), cur({}, D1)), "detail-changed", []);
});
test("an unchanged detail and unchanged tests is explicit-rereview", () => {
  const t = tests(["a", "b"]);
  assertFull(drs(rec(t.before, D0), cur(t.after, D0)), "explicit-rereview", [T("a"), T("b")]);
});
caseEnd();

caseBegin("impl-paths-out-of-scope", "hooks/workflow-gate/review-scope-delta.js");
test("an implementation-only change never yields a delta over impl (impl is out of scope)", () => {
  const t = tests(["a", "b", "c"]);
  const r = drs(rec({ ...t.before, [IMPL]: "old" }), cur({ ...t.after, [IMPL]: "new" }));
  assertFull(r, "explicit-rereview", [T("a"), T("b"), T("c")]);
  assert.ok(!r.review.includes(IMPL), JSON.stringify(r));
});
test("a tests change next to an impl change is tests-only; impl is never reviewed or listed", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  const r = drs(rec({ ...t.before, [IMPL]: "old" }), cur({ ...t.after, [IMPL]: "new" }));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only");
  assert.deepStrictEqual(r.review, [T("a")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c")]);
});
test("the result carries no sources field and no impl-path reason", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  for (const r of [drs(rec(t.before), cur(t.after)), drs(null, cur(t.after)), drs(rec(t.before, D0), cur(t.after, D1))]) {
    assert.ok(!Object.prototype.hasOwnProperty.call(r, "sources"), JSON.stringify(r));
    assert.ok(!["impl-changed", "impl-uncovered", "header-map-unavailable"].includes(r.reason), r.reason);
  }
});
caseEnd();

caseBegin("tests-only-delta", "hooks/workflow-gate/review-scope-delta.js");
test("a tests-only change reviews the changed tests; the rest is inventory", () => {
  const t = tests(["a", "b", "c", "d", "e"], ["d"]);
  const r = drs(rec(t.before, D0), cur({ ...t.after, [T("new")]: "n" }, D0));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only");
  assert.deepStrictEqual(r.review, [T("d"), T("new")]);
  assert.deepStrictEqual(r.inventory, [T("a"), T("b"), T("c"), T("e")]);
  assert.deepStrictEqual(r.deleted, []);
});
test("a deleted test is listed in deleted, not reviewed", () => {
  const t = tests(["a", "b", "c", "d"], ["a"]);
  const r = drs(rec({ ...t.before, [T("gone")]: "g" }), cur(t.after));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only");
  assert.deepStrictEqual(r.review, [T("a")]);
  assert.deepStrictEqual(r.deleted, [T("gone")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c"), T("d")]);
});
caseEnd();

caseBegin("large-change-threshold", "hooks/workflow-gate/review-scope-delta.js");
test("LARGE_CHANGE_REVIEW_RATIO is exported and is 0.5", () => {
  assert.strictEqual(mod().LARGE_CHANGE_REVIEW_RATIO, 0.5);
});
test("tests-only: 2/4 delta, 3/5 and 1/1 full large-change", () => {
  const t4 = tests(["a", "b", "c", "d"], ["a", "b"]);
  const r4 = drs(rec(t4.before), cur(t4.after));
  assert.strictEqual(r4.scope, "delta", JSON.stringify(r4));
  assert.strictEqual(r4.reason, "tests-only");
  const t5 = tests(["a", "b", "c", "d", "e"], ["a", "b", "c"]);
  assertFull(drs(rec(t5.before), cur(t5.after)), "large-change", Object.keys(t5.after).sort());
  const t1 = tests(["a"], ["a"]);
  assertFull(drs(rec(t1.before), cur(t1.after)), "large-change", [T("a")]);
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
  assert.strictEqual(drs(rec(files), cur(files)).reason, "explicit-rereview", "control: the v3 record is valid");
});
test("changes to excluded paths (docs/, CHANGELOG.md) are not changes", () => {
  const t = tests(["a", "b", "c"], ["a"]);
  const r = drs(rec({ ...t.before, "docs/guide.md": "d1", "CHANGELOG.md": "c1" }),
    cur({ ...t.after, "docs/guide.md": "d2", "CHANGELOG.md": "c2" }));
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only");
  assert.deepStrictEqual(r.review, [T("a")]);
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
  assert.strictEqual(r.scope, "delta", JSON.stringify(r));
  assert.strictEqual(r.reason, "tests-only");
  assert.deepStrictEqual(r.review, [T("a")]);
  assert.deepStrictEqual(r.deleted, [T("gone")]);
  assert.deepStrictEqual(r.inventory, [T("b"), T("c"), T("d")]);
});
test("a \"-\" on both sides is no change: the rest unchanged is explicit-rereview without the \"-\" path", () => {
  const t = tests(["a", "b"]);
  const r = drs(rec({ ...t.before, [T("gone")]: "-" }), cur({ ...t.after, [T("gone")]: "-" }));
  assert.strictEqual(r.scope, "full", JSON.stringify(r));
  assert.strictEqual(r.reason, "explicit-rereview");
  assert.deepStrictEqual(r.review, [T("a"), T("b")]);
  assert.deepStrictEqual(r.inventory, []);
  assert.deepStrictEqual(r.deleted, [T("gone")], "full scope lists the current \"-\" path in deleted");
});
test("full scope (no-record, detail-changed): the current \"-\" paths go to deleted, never to review", () => {
  const t = tests(["a", "b"]);
  const curFiles = { ...t.after, [T("gone")]: "-", [T("gone2")]: "-" };
  for (const [label, recorded, curDetail, reason] of [
    ["no record", null, "none", "no-record"],
    ["v2 record", { v: 2, files: t.before, detail: "none" }, "none", "no-record"],
    ["detail changed", rec(t.before, D0), D1, "detail-changed"],
  ]) {
    const r = drs(recorded, cur(curFiles, curDetail));
    assert.strictEqual(r.scope, "full", `${label}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.reason, reason, label);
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
test("the large-change ratio counts only present tests: \"-\" paths do not dilute it", () => {
  // 2 of 3 present tests changed is over 0.5; six "-" paths would make it 2/9 if they counted.
  const t = tests(["a", "b", "c"], ["a", "b"]);
  const dashes = {};
  for (const n of ["d1", "d2", "d3", "d4", "d5", "d6"]) dashes[T(n)] = "-";
  const r = drs(rec({ ...t.before, ...dashes }), cur({ ...t.after, ...dashes }));
  assert.strictEqual(r.scope, "full", JSON.stringify(r));
  assert.strictEqual(r.reason, "large-change");
  assert.deepStrictEqual(r.review, [T("a"), T("b"), T("c")]);
});
caseEnd();
