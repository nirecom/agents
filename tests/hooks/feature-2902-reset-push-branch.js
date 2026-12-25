"use strict";
// Tests: hooks/workflow-mark/reset-handler.js, hooks/workflow-state/review-tests-reopen.js, hooks/workflow-state/effective-state.js, hooks/workflow-state/record-step-verdict.js
// Tags: TL2, hooks, posttooluse, sentinel, reset-from, push-branch, review-tests, scope:issue-specific
// #2902 / #2824 Step 4: RESET_FROM_push_branch on a session whose push_branch is complete. The
// reset is applied to the record (reproduced: silent today), so the gap is the read side: while
// the PR head equals HEAD the network evidence reads push_branch complete again. The hook must say
// so as INFO (a re-push needs a new commit); a non-network step's reset must not. The reopen gate
// is pinned: the reset and recorded-verdict gates never reopen review_tests.
// TL3 gap (what this test does NOT catch):
// - the network evidence itself (PR head == HEAD via the forge): only the offline reconcile is
//   read here, so the read-time return to complete is described, not reproduced.
const { caseBegin, caseEnd, gitInit, isolate } = require("../lib/harness");
// lang-check: ignore — the regex below matches the Japanese output of the hook under test.

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const X = require("./feature-2824-sentinel-refusal-output/fixture").make();
const O = require("../lib/workflow-mark-output");
const ROOT = path.resolve(__dirname, "..", "..");
after(() => { X.cleanup(); restore(); });

const R = (step) => `echo "<<WORKFLOW_RESET_FROM_${step}: re-push after a fix>>"`;
const NEW_COMMIT = /new commit|新しい ?commit/i;
const recorded = (sid, step) => ((X.F.S.readState(sid) || {}).steps || {})[step] || {};

function pushedSession(tag) {
  const sid = X.F.seedWf(tag, ["clarify_intent", "outline", "detail"]);
  X.F.S.markStep(sid, "push_branch", "complete");
  assert.strictEqual(recorded(sid, "push_branch").status, "complete", "fixture: push_branch recorded complete");
  return sid;
}

caseBegin("push-branch-reset", "hooks/workflow-mark/reset-handler.js");
test("RESET_FROM_push_branch is applied to the record and the offline reconcile reads it pending", () => {
  const sid = pushedSession("pb-rec");
  X.mark(sid, R("push_branch"));
  assert.strictEqual(recorded(sid, "push_branch").status, "pending", "push_branch recorded pending");
  assert.strictEqual(X.F.events(sid, "reset").length, 1, "one reset event");
  const { reconcileEffectiveState } = require(path.join(ROOT, "hooks", "workflow-state", "effective-state.js"));
  const eff = reconcileEffectiveState(X.F.S.readState(sid), sid, {});
  assert.strictEqual(eff.steps.push_branch.status, "pending", JSON.stringify(eff.steps.push_branch));
});

test("RESET_FROM_push_branch tells, as INFO, that a re-push needs a new commit", () => {
  const sid = pushedSession("pb-info");
  const r = X.mark(sid, R("push_branch"));
  const why = O.infoFailure(r, /push_branch/);
  assert.strictEqual(why, null, why || "");
  const text = O.additionalContextOf(O.parseStdout(r.stdout));
  assert.match(text, NEW_COMMIT, `names the new-commit requirement: ${text}`);
});

test("a reset of a non-network step does not carry the new-commit note", () => {
  const sid = X.F.seedWf("pb-wc", ["clarify_intent", "outline", "detail"]);
  const r = X.mark(sid, R("write_code"));
  const why = O.infoFailure(r, /write_code/);
  assert.strictEqual(why, null, why || "");
  assert.doesNotMatch(O.additionalContextOf(O.parseStdout(r.stdout)), NEW_COMMIT);
});
caseEnd();

// staleReviewSession(tag) -> {sid, repo}: review_tests complete with a recorded scope that no longer
// matches the repo's staged test, so a reopening gate does reopen it (the control below).
function staleReviewSession(tag) {
  const repo = path.join(X.TMP, `${tag}-repo`).replace(/\\/g, "/");
  gitInit(repo);
  fs.mkdirSync(path.join(repo, "tests"));
  fs.writeFileSync(path.join(repo, "tests", "x.sh"), "echo x\n");
  const g = spawnSync("git", ["-C", repo, "add", "--", "tests/x.sh"], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(g.status, 0, `fixture: git add: ${g.stderr}`);
  const sid = X.nextSid(tag);
  const steps = {};
  for (const s of ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests"]) steps[s] = { status: "complete" };
  steps.detail = { status: "skipped" }; // a ran detail step with no readable detail file is fail-closed (#3143); skipped pins detail to "none"
  steps.review_tests = { status: "complete", review_scope_manifest: require("../lib/review-scope-fixture").seedManifest({ "tests/x.sh": "0".repeat(40) }) };
  for (const s of ["write_code", "run_tests", "review_security", "docs", "review_docs", "user_verification", "cleanup", "pre_final_report_gate", "final_report"]) {
    steps[s] = { status: "pending" };
  }
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), JSON.stringify({ version: 1, session_id: sid, steps }));
  assert.strictEqual(recorded(sid, "review_tests").status, "complete", "fixture: review_tests recorded complete");
  return { sid, repo };
}

// #2929 Step 13: a stale scope at a completion gate records review_delta_due and keeps review_tests complete.
const deltaDue = (sid) => (JSON.parse(fs.readFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), "utf8")).events || [])
  .filter((e) => e && e.step === "review_tests" && (e.kind === "review_delta_due" || e.key === "review_delta_due")).length;
const assertDeltaDue = (sid, res, label) => {
  assert.notStrictEqual((res || {}).kind, "review-tests-reopened", `${label}: no reopen (${JSON.stringify(res)})`);
  assert.strictEqual(recorded(sid, "review_tests").status, "complete", `${label}: review_tests stays complete`);
  assert.strictEqual(deltaDue(sid), 1, `${label}: review_delta_due recorded once`);
};

caseBegin("reopen-gates", "hooks/workflow-state/review-tests-reopen.js");
test("on a stale review scope the mark gate records review_delta_due; the reset and recorded-verdict gates do not", () => {
  const { reopenReviewTestsAfterWriteCode } = require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js"));
  const { sid, repo } = staleReviewSession("reopen");
  assert.deepStrictEqual(reopenReviewTestsAfterWriteCode(sid, repo, "reset"), {});
  assert.deepStrictEqual(reopenReviewTestsAfterWriteCode(sid, repo, "recorded-verdict"), {});
  assert.strictEqual(recorded(sid, "review_tests").status, "complete", "reset / recorded-verdict left review_tests complete");
  assert.strictEqual(deltaDue(sid), 0, "reset / recorded-verdict record no review_delta_due");
  // Control: the same fixture is stale, so the two {} above are the gate's verdict, not the fixture's.
  assertDeltaDue(sid, reopenReviewTestsAfterWriteCode(sid, repo, "mark"), "the mark gate");
});

test("a recorded-verdict skip never completes write_code nor reopens review_tests", () => {
  const { recordStepVerdict, RECORDED_VERDICT_REASONS } = require(path.join(ROOT, "hooks", "workflow-state", "record-step-verdict.js"));
  const { sid, repo } = staleReviewSession("reopen-rv");
  X.F.S.markStep(sid, "outline", "pending", {}, { reentry: { cause: "reset", prefix: "fixture" } });
  const res = recordStepVerdict(sid, "outline", "skipped", { gate: "recorded-verdict", skipReason: RECORDED_VERDICT_REASONS.outline, repoDir: repo });
  assert.strictEqual(res.ok, true, `the recorded-verdict write ran: ${JSON.stringify(res)}`);
  assert.strictEqual(recorded(sid, "outline").status, "skipped", "the recorded-verdict path wrote its skip");
  assert.notStrictEqual(recorded(sid, "write_code").status, "complete");
  assert.strictEqual(recorded(sid, "review_tests").status, "complete", "review_tests not reopened");
});

test("RESET_FROM_write_code leaves write_code pending (the reset gate never completes it)", () => {
  const sid = X.F.seedWf("reopen-wc", ["clarify_intent", "outline", "detail"]);
  X.mark(sid, R("write_code"));
  assert.notStrictEqual(recorded(sid, "write_code").status, "complete");
});
caseEnd();

// committedReviewSession(tag) -> {sid, repo, h0, h1}: tests/x.sh reviewed (v3, head h0) and then
// committed as h1, so the recorded scope is fresh against h0 (#3193 D1).
function committedReviewSession(tag) {
  const repo = path.join(X.TMP, `${tag}-repo`).replace(/\\/g, "/");
  gitInit(repo);
  const git = (...a) => {
    const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@example.invalid", "-c", "user.name=T", ...a], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, `fixture: git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  fs.writeFileSync(path.join(repo, "README.md"), "seed\n");
  git("add", "--", "README.md");
  git("commit", "-qm", "init");
  const h0 = git("rev-parse", "HEAD");
  fs.mkdirSync(path.join(repo, "tests"));
  fs.writeFileSync(path.join(repo, "tests", "x.sh"), "echo x\n");
  git("add", "--", "tests/x.sh");
  const { sid } = staleReviewSession(`${tag}-s`);
  const rec = require("../lib/review-scope-fixture").seedManifest({ "tests/x.sh": git("rev-parse", ":tests/x.sh") }, "none", h0);
  X.F.S.markStep(sid, "review_tests", "complete", { review_scope_manifest: rec });
  git("commit", "-qm", "reviewed");
  return { sid, repo, git, h0, h1: git("rev-parse", "HEAD"), rec };
}
const reviewTestsIo = () => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "review-tests.js"));
const reopenOf = () => require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js")).reopenReviewTestsAfterWriteCode;

caseBegin("reopen-recorded-head-changed-under-the-lock", "hooks/workflow-state/review-tests-reopen.js");
test("#3193 D2: a recorded head that changed between the outside-lock read and decide reads as stale (review_delta_due)", () => {
  const control = committedReviewSession("lock-ctl");
  assert.deepStrictEqual(reopenOf()(control.sid, control.repo, "mark"), {}, "control: the record at h0 is fresh after the commit");
  const fx = committedReviewSession("lock-swap");
  const io = reviewTestsIo();
  const orig = io.recordWriteCodeCompletionScope;
  const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
  let swapped = null;
  io.recordWriteCodeCompletionScope = (sid, snapshot, decide) => {
    // A concurrent re-record lands between the git I/O and the lock: same files, head h1.
    appendEvents(sid, [{ kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
      value: { ...fx.rec, head: fx.h1 }, provenance: "observed", origin: "review-tests-complete" }]);
    swapped = (recorded(sid, "review_tests").review_scope_manifest || {}).head;
    return orig(sid, snapshot, decide);
  };
  let res;
  try {
    res = reopenOf()(fx.sid, fx.repo, "mark");
  } finally {
    io.recordWriteCodeCompletionScope = orig;
  }
  assert.strictEqual(swapped, fx.h1, "premise: the in-lock decide runs on a record whose head moved from h0 to h1");
  assert.notStrictEqual(fx.h0, fx.h1, "premise: h0 and h1 differ");
  assertDeltaDue(fx.sid, res, "head moved under the lock");
});
caseEnd();

caseBegin("write-code-snapshot-has-no-deleted-marker", "hooks/workflow-state/review-tests-reopen.js");
test("#3193 D2: a recorded test removed from the index is stale (review_delta_due); write_code_scope_manifest holds no \"-\"", () => {
  const fx = committedReviewSession("wc-del");
  fx.git("rm", "-q", "--", "tests/x.sh");
  const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
  const cur = ev.computeReviewScopeManifest(fx.repo, { sessionId: fx.sid, baseHead: fx.h0 });
  assert.strictEqual(((cur && cur.files) || {})["tests/x.sh"], "-", `premise: the verify side holds "-" for the removed test: ${JSON.stringify(cur)}`);
  assertDeltaDue(fx.sid, reopenOf()(fx.sid, fx.repo, "mark"), "removed test");
  let wc = recorded(fx.sid, "write_code").write_code_scope_manifest;
  if (typeof wc === "string") wc = JSON.parse(wc);
  assert.ok(wc && wc.v === 1 && wc.files && typeof wc.files === "object", `a v1 snapshot is recorded: ${JSON.stringify(wc)}`);
  assert.ok(!Object.values(wc.files).includes("-"), `no "-" entry in the v1 snapshot: ${JSON.stringify(wc)}`);
  assert.ok(!Object.prototype.hasOwnProperty.call(wc.files, "tests/x.sh"), `the removed test is left out: ${JSON.stringify(wc)}`);
});
caseEnd();
