#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific, dup-group-keep:time-hard-limit, issue-3115, hit-attribution, integration
// #2688 T7: partial reruns merge into one run_tests verdict; the selection comes from the run's own evidence
// (payload test_args, or the run-all arguments on stdout). Parts live in feature-2688-run-parts/: the merge,
// closing and hook-routes cases run here, the rest in -unknown.js (each under the time budget).
// #2669 T10 (hook-routes.js): the same hook records the same hits from every route, bounded and sanitized.
// TL3 gap (what this test does NOT catch):
// - Claude Code itself delivering the PostToolUse call; the hook's input JSON is built by the test.
// - A real run-all.sh or worker writing the results; the run output is written out by hand.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f2688-run-parts");
// input_version resolves its merge base against the protected branches; pin them.
process.env.DEFAULT_BRANCHES = "main,master";
const merge = require("./feature-2688-run-parts/merge");
const closing = require("./feature-2688-run-parts/closing");
const hookRoutes = require("./feature-2688-run-parts/hook-routes");

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

caseBegin("partial-rerun-merges-over-the-full-run", "hooks/workflow-run-tests/run-parts.js");
test("partial-rerun-merges-over-the-full-run", () => noNewFailures(fails, merge.mergesWorkerSelections));
caseEnd();

caseBegin("full-run-rebuilds-run-parts", "hooks/workflow-run-tests/run-parts.js");
test("full-run-rebuilds-run-parts", () => noNewFailures(fails, merge.fullRunRebuilds));
caseEnd();

caseBegin("hit-cleared-only-when-its-id-reruns-clean", "hooks/workflow-run-tests/run-parts.js");
test("hit-cleared-only-when-its-id-reruns-clean", () => noNewFailures(fails, merge.hitClearedOnlyWhenRerunClean));
caseEnd();

caseBegin("unrunnable-never-merges-away", "hooks/workflow-run-tests/run-parts.js");
test("unrunnable-never-merges-away", () => noNewFailures(fails, merge.unrunnableNeverMergesAway));
caseEnd();

caseBegin("unrelated-pass-keeps-earlier-failures", "hooks/workflow-run-tests/run-parts.js");
test("unrelated-pass-keeps-earlier-failures", () => noNewFailures(fails, closing.unrelatedPassKeepsFailures));
caseEnd();

caseBegin("skip-does-not-close-a-failure", "hooks/workflow-run-tests/run-parts.js");
test("skip-does-not-close-a-failure", () => noNewFailures(fails, closing.skipIsNotAPass));
caseEnd();

caseBegin("skip-list-count-mismatch-closes-nothing", "hooks/workflow-run-tests/run-parts.js");
test("skip-list-count-mismatch-closes-nothing", () => noNewFailures(fails, closing.skipListDisagreesClosesNothing));
caseEnd();

caseBegin("overlapping-lists-close-nothing", "hooks/workflow-run-tests/run-parts.js");
test("overlapping-lists-close-nothing", () => noNewFailures(fails, closing.overlappingListsProveNothing));
caseEnd();

caseBegin("failing-rerun-without-hit-closes-the-hit", "hooks/workflow-run-tests/record-run.js");
test("failing-rerun-without-hit-closes-the-hit", () => noNewFailures(fails, closing.failureWithoutHitClosesTheHit));
caseEnd();

caseBegin("later-failure-adds-to-earlier-failure", "hooks/workflow-run-tests/run-parts.js");
test("later-failure-adds-to-earlier-failure", () => noNewFailures(fails, closing.laterFailureAddsUp));
caseEnd();

caseBegin("hit-with-id-closes-only-by-its-own-test", "hooks/workflow-run-tests/run-parts.js");
test("hit-with-id-closes-only-by-its-own-test", () => noNewFailures(fails, closing.hitClosesOnlyByItsOwnTest));
caseEnd();

caseBegin("unlisted-hit-needs-a-full-run", "hooks/workflow-run-tests/run-parts.js");
test("unlisted-hit-needs-a-full-run", () => noNewFailures(fails, closing.unlistedHitNeedsAFullRun));
caseEnd();

caseBegin("deleted-test-file-closes-its-failure", "hooks/workflow-run-tests/run-parts.js");
test("deleted-test-file-closes-its-failure", () => noNewFailures(fails, closing.deletedFileCloses));
caseEnd();

caseBegin("every-route-records-the-same-hits", "hooks/workflow-run-tests.js");
test("every-route-records-the-same-hits", () => noNewFailures(fails, hookRoutes.everyRouteRecordsTheSameHits));
caseEnd();

caseBegin("hit-summary-is-bounded", "hooks/workflow-run-tests.js");
test("hit-summary-is-bounded", () => noNewFailures(fails, hookRoutes.hitSummaryIsBounded));
caseEnd();

caseBegin("a-replayed-outcome-records-the-same-hits", "hooks/workflow-run-tests/dispatch-outcome.js");
test("a-replayed-outcome-records-the-same-hits", () => noNewFailures(fails, hookRoutes.outcomeReplayIsIdempotent));
caseEnd();

caseBegin("hit-summary-is-sanitized", "hooks/workflow-run-tests.js");
test("hit-summary-is-sanitized", () => noNewFailures(fails, hookRoutes.hitSummaryIsSanitized));
caseEnd();

caseBegin("a-run-without-hits-records-none", "hooks/workflow-run-tests.js");
test("a-run-without-hits-records-none", () => noNewFailures(fails, hookRoutes.aRunWithoutHitsRecordsNone));
caseEnd();
