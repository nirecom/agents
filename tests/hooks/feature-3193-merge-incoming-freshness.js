"use strict";
// Tests: hooks/lib/merge-incoming.js, hooks/lib/origin-default-ref.js, hooks/workflow-gate/review-tests-evidence.js
// Tags: TL2, review-tests, review-scope, merge-incoming, fingerprint, reopen, commit-gate, real-git, security, scope:issue-specific, issue-3193, issue-3325
// #3193 D2-D5/D7, #3325: the verify side diffs against the recorded head and drops the paths origin's default
// branch brought in by a merge (during it and after its commit), a fast-forward or a rebase. A path this branch's
// commits touched, a merge of a branch origin/main cannot reach, a hand-resolved path, and a path main never
// changed stay in scope. Only an unreadable recorded head is stale by itself (recorded-head-unreadable).
// The rest is in feature-3193-merge-incoming-freshness-{moved-main,nothing-excluded}.js.
// TL3 gap (what this test does NOT catch):
// - a real /review-tests -> /merge-to-main loop in a live session, where gh pr merge fails on a moved base
// - a clone whose origin/HEAD is unset and whose default branch is neither DEFAULT_BRANCHES nor local
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const { test } = require("node:test");
const h = require("./feature-3193-merge-incoming-freshness/setup")({ caseBegin, caseEnd, test });
const G = require("./feature-3193-merge-incoming-freshness/gitlink")(h);
const F = require("./feature-3193-merge-incoming-freshness/git-failure")(h);

const { TMP, world, body, gate, reopen, assertStale, mergeIncoming, incomingList, INCOMING, mergeMain, commitMerge } = h;
const SKIP = { action: "skip" };

// The PM condition 2 checks at one stage: the gate skips, write_code does not reopen, select names no incoming path.
function assertIncomingIgnored(fx, rec, stage) {
  assert.deepStrictEqual(gate(fx, rec), SKIP, `${stage}: checkReviewTests skips`);
  assert.deepStrictEqual(reopen(fx), {}, `${stage}: no reopen`);
  assert.strictEqual(fx.stepStatus("review_tests"), "complete", `${stage}: review_tests stays complete`);
  const s = fx.select();
  assert.strictEqual(s.status, 0, `${stage}: ${s.stderr}`);
  for (const rel of INCOMING) {
    assert.ok(!s.review.includes(rel) && !s.deleted.includes(rel), `${stage}: ${rel} is neither REVIEW nor DELETED\n${s.stdout}`);
  }
}

caseBegin("incoming-recorded-before-merge", "hooks/workflow-gate/review-tests-evidence.js");
test("(i) a review recorded before the merge stays fresh during the merge and after its commit", () => {
  const fx = world(TMP);
  fx.change("tests/a.sh", body("branch change"));
  const r = fx.record();
  fx.git("commit", "-q", "-m", "branch change");
  const pre = fx.head();
  mergeMain(fx);
  fx.assertRecordedBeforeMerge(r, pre);
  assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
  assertIncomingIgnored(fx, r.rec, "during the merge");
  commitMerge(fx);
  assert.ok(!fx.merging(), "MERGE_HEAD is gone after the commit");
  assertIncomingIgnored(fx, r.rec, "after the commit");
});
caseEnd();

caseBegin("incoming-recorded-after-merge", "hooks/workflow-gate/review-tests-evidence.js");
test("(i') a review recorded during the merge is fresh during the merge and after its commit", () => {
  const fx = world(TMP);
  fx.change("tests/a.sh", body("branch change"));
  fx.git("commit", "-q", "-m", "branch change");
  const pre = fx.head();
  mergeMain(fx);
  fx.change("tests/a.sh", body("edited during the merge"));
  const r = fx.record();
  fx.assertRecordedBeforeMerge(r, pre);
  assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
  assert.ok(!Object.keys(r.rec.files).some((p) => INCOMING.includes(p)), `the record side drops incoming paths: ${JSON.stringify(r.rec)}`);
  assertIncomingIgnored(fx, r.rec, "during the merge");
  commitMerge(fx);
  assert.ok(!fx.merging(), "MERGE_HEAD is gone after the commit");
  assertIncomingIgnored(fx, r.rec, "after the commit");
});
caseEnd();

caseBegin("hand-resolved-conflict-stays-stale", "hooks/workflow-gate/review-tests-evidence.js");
test("(ii) a hand-resolved conflict path is stale during the merge and after its commit", () => {
  const fx = world(TMP);
  fx.change("tests/main-moved.sh", body("branch side"));
  const r = fx.record();
  fx.git("commit", "-q", "-m", "branch side");
  const pre = fx.head();
  const m = fx.tryGit("merge", "--no-commit", "--no-ff", "-q", "origin/main");
  assert.notStrictEqual(m.status, 0, "fixture: the merge conflicts on tests/main-moved.sh");
  fx.change("tests/main-moved.sh", body("resolved by hand"));
  fx.assertRecordedBeforeMerge(r, pre);
  assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
  assertStale(fx, r.rec, "during the merge");
  commitMerge(fx);
  assert.ok(!fx.merging(), "MERGE_HEAD is gone after the commit");
  assertStale(fx, r.rec, "after the commit");
});
caseEnd();

caseBegin("non-origin-merge-never-excludes", "hooks/lib/merge-incoming.js");
test("(iii) security: a merge of a branch origin/main cannot reach never drops the test it adds", () => {
  const fx = world(TMP);
  fx.git("checkout", "-q", "-b", "side");
  fx.change("tests/side.sh", body("unreviewed side test"));
  fx.git("commit", "-q", "-m", "side adds a test");
  fx.git("checkout", "-q", "feature");
  fx.change("tests/a.sh", body("branch change"));
  const r = fx.record();
  fx.git("commit", "-q", "-m", "branch change");
  const pre = fx.head();
  fx.git("merge", "--no-commit", "--no-ff", "-q", "side");
  fx.assertRecordedBeforeMerge(r, pre);
  assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
  assert.deepStrictEqual(incomingList(mergeIncoming.detectIncomingSince(fx.repo, ["tests/side.sh"], { sinceHead: r.rec.head })), [],
    "an unreachable merge source excludes nothing");
  assertStale(fx, r.rec, "during the merge");
  assert.ok(fx.select().review.includes("tests/side.sh"), "select puts the side test in REVIEW");
  commitMerge(fx);
  assert.ok(!fx.merging(), "MERGE_HEAD is gone after the commit");
  assert.deepStrictEqual(incomingList(mergeIncoming.detectIncomingSince(fx.repo, ["tests/side.sh"], { sinceHead: r.rec.head })), []);
  assertStale(fx, r.rec, "after the commit");
});
caseEnd();

caseBegin("absent-on-both-sides-stays-stale", "hooks/lib/merge-incoming.js");
test("(iv) a reviewed test deleted on the branch is not excluded because main lacks it too", () => {
  const fx = world(TMP);
  fx.change("tests/gone.sh", body("branch only"));
  const r = fx.record();
  fx.git("commit", "-q", "-m", "add gone");
  fx.git("rm", "-q", "--", "tests/gone.sh");
  fx.git("commit", "-q", "-m", "drop gone");
  const pre = fx.head();
  mergeMain(fx);
  fx.assertRecordedBeforeMerge(r, pre);
  assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
  const since = (paths) => incomingList(mergeIncoming.detectIncomingSince(fx.repo, paths, { sinceHead: r.rec.head }));
  assert.deepStrictEqual(since(["tests/gone.sh", ...INCOMING]), [...INCOMING].sort(), "only paths M changed are incoming");
  assertStale(fx, r.rec, "during the merge");
  commitMerge(fx);
  assert.ok(!fx.merging(), "MERGE_HEAD is gone after the commit");
  assert.deepStrictEqual(since(["tests/gone.sh", ...INCOMING]), [...INCOMING].sort(), "the second parent gives the same set");
  assertStale(fx, r.rec, "after the commit");
});
caseEnd();

caseBegin("ignored-submodule-change-stays-in-scope", "hooks/lib/merge-incoming.js");
G.ignoredSubmoduleChange();
caseEnd();

caseBegin("staged-main-gitlink-on-older-head-stays-in-scope", "hooks/lib/merge-incoming.js");
G.stagedMainGitlinkOnOlderHead();
caseEnd();

caseBegin("unreadable-default-ref-candidate-excludes-nothing", "hooks/lib/merge-incoming.js");
F.defaultRefSearch();
caseEnd();

require("./feature-3193-merge-incoming-freshness/no-merge")(h);
