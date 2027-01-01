"use strict";
// tests/bin/feature-3331-array-limits.js
// Tests: bin/worker-dispatch/array-limits.js, bin/worker-dispatch/capability.js
// Tags: TL2, worker-dispatch, capability, bounds, run-tests, scope:issue-specific, issue-3331
// #3331: a test selection over the limits of one dispatch is split by the same count checkArray refuses it by.
// TL3 gap (what this test does NOT catch):
// - the command line length a real OS accepts; its measured value is behind the registry's budget.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { checkField } = require("../../bin/worker-dispatch/capability");
const { workers } = require("../../hooks/lib/worker-dispatch-registry");

const SPEC = workers["test-runner"].payloadSpec.test_args;
// The interface the split driver uses:
//   elementCost(text)          -> what one element counts against field.maxCommandLineChars
//   limitError(list, field)    -> the message checkArray gives, or null when the list is inside both limits
//   splitByLimits(list, field) -> {groups} in the order of the list, or {tooLong: element} when one alone is over
const L = () => require("../../bin/worker-dispatch/array-limits");
const accepted = (list, field = SPEC) => checkField(list, { ...SPEC, ...field }, {}, {}).error;
const numbered = (n) => Array.from({ length: n }, (_x, i) => `tests/bin/t${i}.js`);
const costOf = (list) => list.reduce((n, p) => n + L().elementCost(p), 0);

// Every group is one checkArray accepts, and together they are the list itself.
function split(list, field = SPEC) {
  const got = L().splitByLimits(list, field);
  assert.equal(got.tooLong, undefined);
  for (const g of got.groups) assert.equal(accepted(g, field), undefined, `refused by checkArray: ${g.length} elements`);
  assert.deepEqual(got.groups.flat(), list, "no element lost, doubled or moved");
  assert.ok(got.groups.every((g) => g.length > 0));
  return got.groups;
}
// A group is closed only because the next element does not fit.
function assertFull(groups, field = SPEC) {
  groups.slice(0, -1).forEach((g, i) => assert.ok(accepted([...g, groups[i + 1][0]], field), `group ${i + 1} was closed early`));
}

caseBegin("item-limit-boundary", "bin/worker-dispatch/array-limits.js");
test("exactly the item limit is one group, one more makes a second", () => {
  const max = SPEC.maxItems;
  assert.deepEqual(split(numbered(max)).map((g) => g.length), [max]);
  assert.deepEqual(split(numbered(max + 1)).map((g) => g.length), [max, 1]);
  assert.deepEqual(split(numbered(2 * max + 1)).map((g) => g.length), [max, max, 1]);
});
caseEnd();

caseBegin("length-limit-boundary", "bin/worker-dispatch/array-limits.js");
test("exactly the command line budget is one group, one character more makes a second", () => {
  const list = ["tests/a.js", "tests/b c.js", "tests/d.js"];
  const budget = costOf(list);
  assert.deepEqual(split(list, { ...SPEC, maxCommandLineChars: budget }).length, 1);
  assert.deepEqual(split(list, { ...SPEC, maxCommandLineChars: budget - 1 }), [list.slice(0, 2), list.slice(2)]);
});
test("a path with a space, a tab or a quote counts at its quoted length", () => {
  assert.equal(L().elementCost("tests/a.js"), "tests/a.js".length + 1);
  for (const p of ["tests/a b.js", "tests/a\tb.js", 'tests/a"b.js']) assert.equal(L().elementCost(p), 2 * p.length + 3);
});
test("a long list of paths with spaces is split by length before the item limit is reached", () => {
  const list = Array.from({ length: 200 }, (_x, i) => `tests/bin/${"long name ".repeat(9)}${i}.js`);
  assert.ok(accepted(list), "one dispatch cannot hold the list");
  const groups = split(list);
  assert.ok(groups.length > 1 && groups[0].length < SPEC.maxItems);
  assertFull(groups);
});
test("a list over both limits stays inside both", () => {
  const list = Array.from({ length: 600 }, (_x, i) => (i % 2 ? `tests/s${i}.js` : `tests/${"q ".repeat(i % 90)}${i}.js`));
  assertFull(split(list));
});
caseEnd();

caseBegin("one-element-over-the-budget", "bin/worker-dispatch/array-limits.js");
test("an element no group can hold is named and nothing is split", () => {
  const long = `tests/${"a".repeat(SPEC.maxCommandLineChars)}.js`;
  for (const list of [[long], ["tests/a.js", long, "tests/b.js"]]) {
    const got = L().splitByLimits(list, SPEC);
    assert.equal(got.tooLong, long);
    assert.equal(got.groups, undefined, "a part of the list must not look like a result");
  }
});
test("an element of exactly the budget is a group of its own", () => {
  const field = { ...SPEC, maxCommandLineChars: 20 };
  const exact = "x".repeat(19);
  assert.deepEqual(split(["a.js", exact, "b.js"], field), [["a.js"], [exact], ["b.js"]]);
  assert.equal(L().splitByLimits([`${exact}x`], field).tooLong, `${exact}x`);
});
caseEnd();

caseBegin("empty-input", "bin/worker-dispatch/array-limits.js");
test("an empty list has no group", () => assert.deepEqual(split([]), []));
caseEnd();

caseBegin("check-array-uses-the-same-count", "bin/worker-dispatch/capability.js");
test("checkArray refuses exactly what limitError refuses, with the same words", () => {
  const max = SPEC.maxItems;
  const pad = (over) => [`tests/${"a".repeat(SPEC.maxCommandLineChars - "tests/".length - 1 + over)}`];
  for (const [list, words] of [[[], null], [numbered(max), null], [pad(0), null],
    [numbered(max + 1), `exceeds the ${max} item limit`], [pad(1), `exceeds the ${SPEC.maxCommandLineChars} character command-line budget`]]) {
    assert.equal(L().limitError(list, SPEC), words);
    assert.equal(accepted(list), words === null ? undefined : words);
  }
});
test("a field without a budget is limited by its items only", () => {
  const field = { maxItems: 2 };
  assert.equal(L().limitError(["x".repeat(99999)], field), null);
  assert.deepEqual(L().splitByLimits(["a", "b", "x".repeat(99999)], field), { groups: [["a", "b"], ["x".repeat(99999)]] });
});
caseEnd();
