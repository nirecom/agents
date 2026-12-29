"use strict";
// Tests: bin/settle-fallback-review, bin/lib/review-groups/fallback-settle.js, bin/lib/review-baseline/served.js
// Tags: TL2, scope:issue-specific, issue-3373, review-baseline, cc-fallback, test-review, security-code, test-lang-exception:e2e, pwsh-not-required
// #3373 Step 9: a file edited between the brief and the settle was not reviewed as it is now, so it becomes Dropped.
// TL3 gap: no real subagent takes the time in which the author edits.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { Run, body, testReport, scanReport, put } = require("./feature-3373-fallback/fixture");

const A = "tests/a.sh";
const B = "tests/b.sh";
const OLD = "tests/old.sh";
const ONE_GROUP = { env: { CODEX_REVIEW_MAX_DIFF_LINES: "5000" } };
const APPROVED = testReport(["APPROVED"], [A, B]);

// check(fx, edit, answer, want) — the edit after the brief, one settle, and its result.
function check(fx, edit, answer, completeness, dropped) {
  assert.strictEqual(fx.groups.length, 1, "precondition: one group");
  fx.rewind("repo");
  put(fx.groups[0], answer);
  edit(fx);
  const r = fx.settle();
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(r.groups, [], "an edited file is not sent again");
  assert.deepStrictEqual([r.completeness, fx.dropped()], [completeness, dropped]);
}
function start(format, files, options, ...briefArgs) {
  const fx = new Run(format, files, { ...ONE_GROUP, ...options });
  const r = fx.brief(...briefArgs);
  assert.strictEqual(r.rc, 0, r.err);
  fx.mark();
  return fx;
}
const TWO = () => ({ [A]: body("alpha"), [B]: body("beta") });

caseBegin("a-full-test-review-compares-the-index-and-the-worktree", "bin/lib/review-baseline/served.js");
test("test-review full: a staged edit and an unstaged edit each drop the test", () => {
  const fx = start("test-review", TWO());
  check(fx, () => {}, APPROVED, "COMPLETE", []);
  check(fx, (f) => f.stage(B, body("edited")), APPROVED, "PARTIAL", [B]);
  check(fx, (f) => f.write(B, body("edited")), APPROVED, "PARTIAL", [B]);
});
caseEnd();

caseBegin("a-delta-test-review-compares-what-its-diffs-showed", "bin/lib/review-baseline/served.js");
test("test-review delta: an edit of a shown test and the return of a deleted one are dropped", () => {
  const fx = new Run("test-review", { ...TWO(), [OLD]: body("old") }, ONE_GROUP);
  fx.assemble();
  fx.record();
  fx.seedRound1();
  fx.stage(B, body("second"));
  fs.rmSync(path.join(fx.repo, OLD));
  fx.git("add", "-A");
  const r = fx.brief();
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(fx.groups.length > 0, "precondition: the brief hands out groups");
  assert.ok(fx.groups[0].text.includes("echo second 1"), "precondition: the input holds the delta diff");
  fx.mark();
  check(fx, () => {}, APPROVED, "COMPLETE", []);
  check(fx, (f) => f.stage(B, body("third")), APPROVED, "PARTIAL", [B]);
  check(fx, (f) => f.stage(OLD, body("back")), APPROVED, "PARTIAL", [OLD]);
});
caseEnd();

caseBegin("a-security-review-compares-the-worktree-without-a-read-list", "bin/settle-fallback-review");
test("security-code: an edit, a removal and a recreated deletion are dropped; a deletion that stays is reviewed", () => {
  const fx = start("security-code", TWO(), { base: { [OLD]: body("old") }, deleted: [OLD] });
  const answer = scanReport("complete");
  check(fx, () => {}, answer, "COMPLETE", []);
  check(fx, (f) => f.write(B, body("edited")), answer, "PARTIAL", [B]);
  check(fx, (f) => fs.rmSync(path.join(f.repo, B)), answer, "PARTIAL", [B]);
  // The deletion is staged, so the index lacks the path; only the disk tells that the file is back.
  check(fx, (f) => f.write(OLD, body("back")), answer, "PARTIAL", [OLD]);
});
test("security-code: a mode change after the brief drops the file", { skip: process.platform === "win32" }, () => {
  const fx = start("security-code", TWO());
  check(fx, (f) => fs.chmodSync(path.join(f.repo, B), 0o755), scanReport("complete"), "PARTIAL", [B]);
});
caseEnd();

caseBegin("an-edit-during-the-resend-is-found-at-the-last-settle", "bin/lib/review-groups/fallback-settle.js");
for (const [format, approved] of [["test-review", APPROVED], ["security-code", scanReport("complete")]]) {
  test(`${format}: a test edited after the resend was asked for is dropped, whichever group had it`, () => {
    const fx = start(format, TWO(), { env: { CODEX_REVIEW_MAX_DIFF_LINES: "20" } });
    const alpha = fx.owner(A, "echo alpha 1");
    const beta = fx.owner(B, "echo beta 1");
    for (const [edited, dropped] of [[null, []], [B, [B]], [A, [A]]]) {
      fx.rewind("repo");
      put(alpha, approved);
      const asked = fx.settle();
      assert.deepStrictEqual(asked.groups.map((g) => g.id), [beta.id], asked.err);
      put(asked.groups[0], approved);
      if (edited) fx.stage(edited, body("edited"));
      const r = fx.settle();
      assert.strictEqual(r.rc, 0, r.err);
      assert.deepStrictEqual(r.groups, [], "no second resend");
      assert.deepStrictEqual([r.completeness, fx.dropped()], [edited ? "PARTIAL" : "COMPLETE", dropped], `edited: ${edited}`);
    }
  });
}
caseEnd();

caseBegin("a-file-that-cannot-be-shown-stays-unreviewed", "bin/lib/review-groups/fallback-settle.js");
for (const [format, approved] of [["test-review", APPROVED], ["security-code", scanReport("complete")]]) {
  test(`${format}: one oversize file beside a reviewed one leaves only itself`, () => {
    const fx = start(format, { [A]: body("alpha"), "tests/big.sh": body("big", 60) }, { env: { CODEX_REVIEW_MAX_DIFF_LINES: "20" } });
    check(fx, () => {}, approved, "PARTIAL", ["tests/big.sh"]);
  });
}
caseEnd();

caseBegin("an-input-with-an-untrusted-base-is-unreviewed-as-a-whole", "bin/lib/review-groups/fallback-settle.js");
test("security-code: a complete scan over a suspect base is PARTIAL and drops every shown file", () => {
  const fx = start("security-code", TWO(), {}, "--base-state", "SUSPECT");
  check(fx, () => {}, scanReport("complete"), "PARTIAL", [A, B]);
});
caseEnd();
