"use strict";
// Shared assertions of tests/hooks/feature-3193-merge-incoming-freshness*.js: the three readers of the verify
// side (the commit gate, the write_code completion, select-review-scope) checked on one fixture.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function judgments({ gate, reopen, assertStale, mergeIncoming, incomingList, INCOMING }) {
  const rawEvents = (fx) => JSON.parse(fs.readFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${fx.sid}.json`), "utf8")).events || [];
  // #2929 Step 13: a stale / missing scope after write_code records review_delta_due once and leaves
  // review_tests complete with no step_reentry; only an unavailable scope keeps the reopen.
  const assertDeltaDue = (fx, label) => {
    const res = reopen(fx);
    assert.notStrictEqual(res.kind, "review-tests-reopened", `${label}: no reopen (${JSON.stringify(res)})`);
    assert.strictEqual(fx.stepStatus("review_tests"), "complete", `${label}: review_tests stays complete`);
    const evs = rawEvents(fx).filter((e) => e && e.step === "review_tests");
    assert.strictEqual(evs.filter((e) => e.kind === "step_reentry").length, 0, `${label}: no step_reentry`);
    assert.strictEqual(evs.filter((e) => e.kind === "review_delta_due" || e.key === "review_delta_due").length, 1,
      `${label}: review_delta_due recorded once`);
  };
  // The reviewed content is unchanged: nothing asks for another review.
  const assertAllFresh = (fx, rec, stage) => {
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, `${stage}: the commit gate passes`);
    assert.deepStrictEqual(reopen(fx), {}, `${stage}: write_code completion asks for nothing`);
    assert.strictEqual(fx.stepStatus("review_tests"), "complete", `${stage}: review_tests stays complete`);
    const s = fx.select();
    assert.strictEqual(s.status, 0, `${stage}: ${s.stderr}`);
    assert.deepStrictEqual([s.scope, s.reason, s.review, s.deleted], ["unchanged", "no-change", [], []], `${stage}: ${s.stdout}`);
  };
  // Exactly `review` / `deleted` need a review: the gate blocks and select names those paths alone.
  const assertOnlyDue = (fx, rec, { review = [], deleted = [] }, stage) => {
    assert.strictEqual(assertStale(fx, rec, stage).detail, undefined, `${stage}: the recorded head is readable`);
    assert.strictEqual(reopen(fx).kind, "review-tests-delta-due", `${stage}: write_code completion makes a delta due`);
    const s = fx.select();
    assert.strictEqual(s.status, 0, `${stage}: ${s.stderr}`);
    assert.deepStrictEqual([s.scope, s.review, s.deleted], ["delta", [...review].sort(), [...deleted].sort()], `${stage}: ${s.stdout}`);
  };
  // The staged edit of `rel` is due, and stays due once it is committed and the index is clean.
  const assertDueStagedAndCommitted = (fx, rec, rel) => {
    assertOnlyDue(fx, rec, { review: [rel] }, "staged");
    fx.git("commit", "-q", "-m", "edit after the review");
    assert.strictEqual(fx.git("status", "--porcelain").stdout, "", "fixture: index and worktree are clean");
    assertOnlyDue(fx, rec, { review: [rel] }, "committed");
  };
  // incoming(fx, rec, extra): the excluded paths among every path of the fixture and `extra`.
  const incoming = (fx, rec, extra = []) => incomingList(mergeIncoming.detectIncomingSince(
    fx.repo, ["tests/a.sh", "tests/b.sh", ...INCOMING, ...extra], { sinceHead: rec.head }));
  // recordReviewed(fx): tests/a.sh staged and reviewed at the current HEAD.
  const recordReviewed = (fx) => { fx.change("tests/a.sh", "# reviewed a\n"); return fx.record().rec; };
  const fastForward = (fx) => fx.git("merge", "-q", "--ff-only", "origin/main");
  const rebaseMain = (fx) => { fx.git("commit", "-q", "-m", "reviewed"); fx.git("rebase", "-q", "origin/main"); };
  return { rawEvents, assertDeltaDue, assertAllFresh, assertOnlyDue, assertDueStagedAndCommitted, incoming, recordReviewed, fastForward, rebaseMain };
};
