"use strict";
// Tests: hooks/workflow-gate/review-tests-evidence.js, hooks/workflow-state/review-tests-reopen.js, hooks/workflow-gate/review-tests-checker.js, bin/select-review-scope.js, hooks/workflow-gate/review-scope-delta.js
// Tags: TL2, review-tests, review-scope, detail-hash, fingerprint, reopen, commit-gate, real-git, scope:issue-specific, issue-3143, issue-2929, issue-3325
// #3143 S6: the review scope is the staged tests plus the detail-plan hash (manifest v3). An
// impl-only change leaves review_tests fresh; a test or detail change makes it stale, which the
// commit gate blocks; since #2929 write_code no longer reopens review_tests on stale. A complete
// detail step whose plan cannot be read fails closed (fingerprint-unavailable); a v1 record is missing.
// #3325: a readable recorded head is the base even when it is no ancestor of HEAD; an unreadable one is stale.
// TL3 gap (what this test does NOT catch):
// - a real /write-code -> /review-tests loop in a live session reacting to the reopen notice
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3143-scope-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const { makeFixture } = require("./feature-3143-review-scope/fixture");
const M = require("./feature-3143-review-scope/manifest");
const G = require("./feature-3143-review-scope/gate-and-reopen");
const H = require("./feature-3143-review-scope/recorded-head");
const h = { test, fixture: (files, opts) => makeFixture(TMP, files, opts) };

caseBegin("impl-only-fresh-test-change-stale", "hooks/workflow-gate/review-tests-evidence.js");
M.implOnlyChange(h);
caseEnd();

caseBegin("detail-hash-in-manifest", "hooks/workflow-gate/review-tests-evidence.js");
M.detailHash(h);
caseEnd();

caseBegin("detail-unreadable-fails-closed", "hooks/workflow-gate/review-tests-checker.js");
M.detailUnreadable(h);
caseEnd();

caseBegin("v1-record-is-missing", "hooks/workflow-gate/review-tests-evidence.js");
M.v1Record(h);
caseEnd();

caseBegin("select-review-scope-fingerprint-matches", "bin/select-review-scope.js");
M.selectFingerprint(h);
caseEnd();

caseBegin("select-review-scope-detail-unreadable", "bin/select-review-scope.js");
G.selectDetailUnreadable(h);
caseEnd();

caseBegin("zero-tests-only-detail-changed", "hooks/workflow-state/review-tests-reopen.js");
G.zeroTestsDetailChanged(h);
caseEnd();

caseBegin("zero-tests-detail-none", "hooks/workflow-state/review-tests-reopen.js");
G.zeroTestsDetailNone(h);
caseEnd();

caseBegin("zero-tests-detail-unchanged", "hooks/workflow-gate/review-tests-checker.js");
G.zeroTestsDetailUnchanged(h);
caseEnd();

caseBegin("test-change-blocks-commit-gate", "hooks/workflow-gate/review-tests-checker.js");
G.testChangeBlocksGate(h);
caseEnd();

caseBegin("test-change-reopens-review-tests", "hooks/workflow-state/review-tests-reopen.js");
G.testChangeReopens(h);
caseEnd();

caseBegin("recorded-test-deletion-with-complete-detail-goes-stale", "hooks/workflow-state/review-tests-reopen.js");
G.recordedTestDeletion(h);
caseEnd();

caseBegin("readable-non-ancestor-head-is-the-base", "hooks/workflow-gate/review-tests-evidence.js");
H.readableNonAncestor(h);
caseEnd();

caseBegin("unreadable-head-is-stale-until-a-full-review", "hooks/workflow-gate/review-tests-evidence.js");
H.unreadableHead(h);
caseEnd();

caseBegin("head-check-without-an-exit-code-is-unavailable", "hooks/workflow-gate/review-tests-evidence.js");
H.headCheckFailure(h);
caseEnd();
