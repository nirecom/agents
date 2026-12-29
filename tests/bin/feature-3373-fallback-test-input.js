"use strict";
// Tests: bin/lib/review-groups/fallback-plan.js, bin/lib/test-review-input/path-list.js, bin/lib/test-review-input/index-record.js
// Tags: TL2, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, test-lang-exception:e2e, pwsh-not-required
// #3373: what each test-reviewer subagent is given. Its own tests, and in every input the deleted tests and the inventory.
// TL3 gap: no real test-reviewer subagent reads the inputs.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { Run, body, section } = require("./feature-3373-fallback/fixture");

const OLD = "tests/old.sh";
const THREE = { "tests/a.sh": body("alpha"), "tests/b.sh": body("beta"), "tests/c.sh": body("gamma") };
const NAMES = Object.keys(THREE);
const LIMIT = { CODEX_REVIEW_MAX_DIFF_LINES: "30" };

function threeGroups(fx) {
  const r = fx.brief();
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(fx.groups.length, 3, "one group per test");
}
// inEvery(fx, inventory) — the parts no group may lack: the deleted test, and the tests reviewed before and not changed.
function inEvery(fx, inventory) {
  for (const g of fx.groups) {
    assert.ok(section(g.text, "Deleted tests").includes(OLD), `group ${g.id} names the deleted test`);
    const listed = section(g.text, "Test inventory").split("\n").filter((l) => l !== "");
    assert.deepStrictEqual(listed, inventory, `group ${g.id} has the whole inventory`);
  }
}
// each(fx, held) — held(group) lists the tests a group is given; every test must be given to one group.
const each = (fx, held) => assert.deepStrictEqual(fx.groups.map(held).sort(), NAMES.map((p) => [p]));

caseBegin("each-group-gets-its-own-tests-and-the-common-lists", "bin/lib/review-groups/fallback-plan.js");
test("full: each path list holds one test", () => {
  const fx = new Run("test-review", THREE, { base: { [OLD]: body("old") }, deleted: [OLD] });
  threeGroups(fx);
  each(fx, (g) => NAMES.filter((p) => section(g.text, "Review targets").includes(p)));
  inEvery(fx, ["(none)"]);
});
test("delta: each input holds the diff of one test", () => {
  const kept = { "tests/kept1.sh": body("kept1"), "tests/kept2.sh": body("kept2") };
  const fx = new Run("test-review", { ...THREE, ...kept, [OLD]: body("old") }, { env: LIMIT });
  fx.assemble();
  fx.record();
  fx.seedRound1();
  NAMES.forEach((p, i) => fx.write(p, `${THREE[p]}${body(`second${i}`, 16)}`));
  fs.rmSync(path.join(fx.repo, OLD));
  fx.git("add", "-A");
  threeGroups(fx);
  each(fx, (g) => NAMES.filter((p, i) => g.text.includes(`+echo second${i} 1`)));
  inEvery(fx, Object.keys(kept).map((p) => `- ${p}`));
});
caseEnd();

caseBegin("a-dropped-deletion-is-named-in-the-next-input", "bin/lib/test-review-input/index-record.js");
test("a deletion nobody reviewed is a deleted test of the next round, also when nothing else changed", () => {
  const fx = new Run("test-review", THREE, { base: { [OLD]: body("old") }, deleted: [OLD], env: LIMIT });
  fx.assemble();
  fx.record();
  fx.seedRound1({ dropped: [OLD] });
  const r = fx.brief();
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fx.groups.length > 0, "the round has an input");
  for (const g of fx.groups) assert.ok(section(g.text, "Deleted tests").includes(OLD), `group ${g.id} names the deleted test`);
});
caseEnd();
