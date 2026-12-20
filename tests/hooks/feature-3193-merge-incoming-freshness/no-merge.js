"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness.js that need no merge of origin/main to stay
// fresh: rebase (v) and an unreadable head object (v-b), committing the reviewed content (vi), deletions (vii), a write_code change after a
// commit (viii), the unchanged detectMergeIncoming (ix), a v2 record, and the origin default-ref resolver.
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const { seedManifest } = require(path.join(ROOT, "tests", "lib", "review-scope-fixture.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const INHERIT = { origin: "session-inherit", provenance: "backfilled" };

module.exports = function register(h) {
  const { caseBegin, caseEnd, test, world, body, gate, reopen, assertStale, mergeIncoming, incomingList, INCOMING, mergeMain } = h;
  const SKIP = { action: "skip" };
  const REOPENED = { kind: "review-tests-reopened", detail: "write-code-stale" };

  caseBegin("rebase-head-not-ancestor", "hooks/workflow-gate/review-tests-evidence.js");
  test("(v) a rebase leaves a recorded head that is no ancestor: stale with recorded-head-not-ancestor, select full", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("first"));
    fx.git("commit", "-q", "-m", "first");
    fx.change("tests/a.sh", body("second"));
    const r = fx.record();
    fx.git("commit", "-q", "-m", "second");
    assert.strictEqual(r.rec.head, r.at, `the recorded head is the HEAD at record time: ${JSON.stringify(r.rec)}`);
    fx.git("rebase", "-q", "origin/main");
    assert.ok(!fx.merging(), "MERGE_HEAD is absent");
    assert.ok(!fx.isAncestor(r.rec.head, fx.head()), "fixture: the rebase rewrote the recorded head away");
    const g = assertStale(fx, r.rec, "after the rebase");
    assert.match(JSON.stringify(g), /recorded-head-not-ancestor/, "the block names the detail");
    const s = fx.select();
    assert.strictEqual(s.status, 0, s.stderr);
    assert.deepStrictEqual([s.scope, s.reason], ["full", "no-record"], s.stdout);
    assert.deepStrictEqual(reopen(fx), REOPENED, "write_code reopens review_tests after the rebase");
    assert.strictEqual(fx.stepStatus("review_tests"), "pending");
  });
  caseEnd();

  caseBegin("unreadable-head-object-not-ancestor", "hooks/workflow-gate/review-tests-evidence.js");
  test("(v-b) a recorded head with no object in the repo: stale with recorded-head-not-ancestor, and write_code reopens", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("reviewed"));
    const r = fx.record();
    const bogus = { ...r.rec, head: "e".repeat(40) };
    assert.notStrictEqual(fx.tryGit("cat-file", "-e", `${bogus.head}^{commit}`).status, 0, "fixture: the head object is unreadable");
    appendEvents(fx.sid, [{ kind: "step_annotation", step: "review_tests", key: "review_scope_manifest", value: bogus, ...INHERIT }], INHERIT);
    const g = assertStale(fx, bogus, "unreadable head");
    assert.match(JSON.stringify(g), /recorded-head-not-ancestor/, "the block names the detail");
    assert.deepStrictEqual(reopen(fx), REOPENED);
    assert.strictEqual(fx.stepStatus("review_tests"), "pending");
  });
  caseEnd();

  caseBegin("reviewed-content-committed-stays-match", "hooks/workflow-gate/review-tests-evidence.js");
  test("(vi) committing the reviewed content stays match; select is full explicit-rereview with nothing deleted", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("reviewed"));
    const r = fx.record();
    fx.git("commit", "-q", "-m", "reviewed");
    assert.strictEqual(r.rec.head, r.at, JSON.stringify(r.rec));
    assert.ok(!fx.merging(), "MERGE_HEAD is absent");
    assert.deepStrictEqual(gate(fx, r.rec), SKIP);
    assert.deepStrictEqual(reopen(fx), {});
    const s = fx.select();
    assert.strictEqual(s.status, 0, s.stderr);
    assert.deepStrictEqual([s.scope, s.reason, s.deleted], ["full", "explicit-rereview", []], s.stdout);
  });
  caseEnd();

  caseBegin("deleted-test-goes-stale-and-deleted", "hooks/workflow-gate/review-tests-evidence.js");
  test("(vii) deleting a recorded test (a) or an unrecorded test in head (b) is stale; select lists it in DELETED only", () => {
    for (const [label, gone] of [["(a) recorded", "tests/a.sh"], ["(b) unrecorded, in head", "tests/b.sh"]]) {
      const fx = world(h.TMP);
      fx.change("tests/a.sh", body("reviewed"));
      const r = fx.record();
      assert.strictEqual(r.rec.detail, "none", label);
      assert.strictEqual(label.startsWith("(a)"), gone in r.rec.files, `${label}: fixture record membership`);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.git("rm", "-q", "--", gone);
      assert.ok(!fx.merging(), "MERGE_HEAD is absent");
      assertStale(fx, r.rec, label);
      const s = fx.select();
      assert.strictEqual(s.status, 0, `${label}: ${s.stderr}`);
      assert.ok(s.deleted.includes(gone), `${label}: DELETED lists ${gone}\n${s.stdout}`);
      assert.ok(!s.review.includes(gone), `${label}: REVIEW omits ${gone}\n${s.stdout}`);
    }
  });
  caseEnd();

  caseBegin("write-code-change-after-commit", "hooks/workflow-gate/review-tests-evidence.js");
  test("(viii) after a commit, one changed test reopens review_tests and select reviews only that test", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("reviewed a"));
    fx.change("tests/b.sh", body("reviewed b"));
    const r = fx.record();
    fx.git("commit", "-q", "-m", "reviewed");
    assert.strictEqual(r.rec.head, r.at, JSON.stringify(r.rec));
    fx.change("tests/b.sh", body("write_code change"));
    assert.deepStrictEqual(reopen(fx), { kind: "review-tests-reopened", detail: "write-code-stale" });
    assert.strictEqual(fx.stepStatus("review_tests"), "pending");
    const s = fx.select();
    assert.strictEqual(s.status, 0, s.stderr);
    assert.deepStrictEqual(s.review, ["tests/b.sh"], s.stdout);
    assert.ok(!s.deleted.includes("tests/a.sh"), `the committed reviewed path is not DELETED\n${s.stdout}`);
  });
  caseEnd();

  caseBegin("detect-merge-incoming-unchanged", "hooks/lib/merge-incoming.js");
  test("(ix) detectMergeIncoming keeps its signature and result, a non-origin merge included", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("branch change"));
    fx.git("commit", "-q", "-m", "branch change");
    assert.strictEqual(mergeIncoming.detectMergeIncoming(fx.repo, ["tests/a.sh"]).state, mergeIncoming.MERGE_INCOMING_STATE.NOT_MERGING);
    mergeMain(fx);
    const all = ["tests/a.sh", ...INCOMING];
    const r = mergeIncoming.detectMergeIncoming(fx.repo, all);
    assert.strictEqual(r.state, mergeIncoming.MERGE_INCOMING_STATE.MERGING);
    assert.deepStrictEqual(incomingList(r), [...INCOMING].sort());
    fx.git("merge", "--abort");
    fx.git("checkout", "-q", "-b", "side", "HEAD~1");
    fx.change("tests/side.sh", body("side"));
    fx.git("commit", "-q", "-m", "side");
    fx.git("checkout", "-q", "feature");
    fx.git("merge", "--no-commit", "--no-ff", "-q", "side");
    assert.deepStrictEqual(incomingList(mergeIncoming.detectMergeIncoming(fx.repo, ["tests/side.sh"])), ["tests/side.sh"],
      "the old function has no reachability rule");
  });
  caseEnd();

  caseBegin("v2-record-is-missing", "hooks/workflow-gate/review-tests-evidence.js");
  test("a v2 record (no head) reads as missing and blocks with fingerprint-missing", () => {
    const fx = world(h.TMP);
    fx.change("tests/a.sh", body("reviewed"));
    const v3 = seedManifest({ "tests/a.sh": "0".repeat(40) }, "none", fx.head());
    const v2 = { v: 2, files: v3.files, detail: v3.detail };
    assert.deepStrictEqual(gate(fx, v2), { action: "block", reason: "fingerprint-missing" });
  });
  caseEnd();

  caseBegin("origin-default-ref-resolution", "hooks/lib/origin-default-ref.js");
  test("the default ref resolves origin/HEAD, then origin/<DEFAULT_BRANCHES>; unresolvable excludes nothing", () => {
    const odr = require(path.join(ROOT, "hooks", "lib", "origin-default-ref.js"));
    const fx = world(h.TMP);
    const run = (args) => { const r = fx.tryGit(...args); return { status: r.status, stdout: r.stdout }; };
    assert.strictEqual(odr.originDefaultRef(run), "refs/remotes/origin/main");
    fx.git("remote", "set-head", "origin", "-d");
    assert.strictEqual(odr.originDefaultRef(run), "refs/remotes/origin/main", "origin/<DEFAULT_BRANCHES>");
    assert.deepStrictEqual(odr.defaultBranches(), ["main"]);
    fx.change("tests/a.sh", body("branch change"));
    const r = fx.record();
    fx.git("commit", "-q", "-m", "branch change");
    fx.git("update-ref", "-d", "refs/remotes/origin/main");
    fx.git("merge", "--no-commit", "--no-ff", "-q", "FETCH_HEAD");
    assert.ok(fx.merging(), "MERGE_HEAD is present during the merge");
    const prev = process.env.DEFAULT_BRANCHES;
    process.env.DEFAULT_BRANCHES = "no-such-branch";
    try {
      assert.strictEqual(odr.originDefaultRef(run), null);
      assert.deepStrictEqual(incomingList(mergeIncoming.detectIncomingSince(fx.repo, INCOMING, { sinceHead: r.rec.head })), []);
    } finally {
      process.env.DEFAULT_BRANCHES = prev;
    }
  });
  caseEnd();
};
