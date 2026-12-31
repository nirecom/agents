#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific, dup-group-keep:time-hard-limit, issue-3115
// #2688 T7: partial reruns merge into one run_tests verdict. The selection comes from the
// run's own evidence (payload test_args, or the run-all arguments on stdout). Parts live in
// feature-2688-run-parts/; this file runs the merge and closing cases, -unknown.js the rest
// (each under the time budget).
// TL3 gap (what this test does NOT catch):
// - The PostToolUse payload Claude Code really sends for a run-all or worker-dispatch call.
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
