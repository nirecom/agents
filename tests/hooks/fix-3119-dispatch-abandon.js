#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-state/dispatch-abandon.js, hooks/workflow-state/dispatch-settlement.js, hooks/workflow-run-tests/run-parts.js, bin/workflow/lib/run-tests-baseline-evidence/preconditions.js
// Tags: TL2, hooks, run-tests, dispatch-outcome, run-parts, fail-closed, scope:issue-specific
// #3119: a dispatch whose owner died is settled (.abandoned) by the hook; settling never
// completes run_tests, and an outcome of a settled or pre-settlement dispatch is ingested with no
// grant (green consumed only, anything else add-only). Parts: fix-3119-dispatch-abandon/.
// TL3 gap (what this test does NOT catch):
// - a real worker-dispatch dying with its Claude Code session (detail Step 8, V-1, is manual);
// - a real reboot between dispatch and settlement (the pre-boot owner is a recorded uptime).

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f3119-dispatch-abandon");
// input_version resolves its merge base against the protected branches; pin them.
process.env.DEFAULT_BRANCHES = "main,master";
const settle = require("./fix-3119-dispatch-abandon/settle");
const late = require("./fix-3119-dispatch-abandon/late");
const derive = require("./fix-3119-dispatch-abandon/derive");

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

caseBegin("dead-owner-settles-then-path-run-completes", "hooks/workflow-run-tests/dispatch-outcome.js");
test("dead-owner-settles-then-path-run-completes", () => noNewFailures(fails, settle.deadOwnerSettlesThenPathRunCompletes));
caseEnd();

caseBegin("alive-owner-does-not-settle", "hooks/workflow-run-tests/dispatch-outcome.js");
test("alive-owner-does-not-settle", () => noNewFailures(fails, settle.aliveOwnerDoesNotSettle));
caseEnd();

caseBegin("start-time-timeout-does-not-settle", "hooks/workflow-run-tests/dispatch-outcome.js");
test("start-time-timeout-does-not-settle", () => noNewFailures(fails, settle.startTimeTimeoutDoesNotSettle));
caseEnd();

caseBegin("reused-pid-settles-on-ingest", "hooks/workflow-run-tests/dispatch-outcome.js");
test("reused-pid-settles-on-ingest", () => noNewFailures(fails, settle.reusedPidSettlesOnIngest));
caseEnd();

caseBegin("full-run-does-not-settle-owned-marker", "hooks/workflow-run-tests/dispatch-outcome.js");
test("full-run-does-not-settle-owned-marker", () => noNewFailures(fails, settle.fullRunDoesNotSettleOwnedMarker));
caseEnd();

caseBegin("preboot-dispatch-settles-without-spawn", "hooks/workflow-run-tests/dispatch-outcome.js");
test("preboot-dispatch-settles-without-spawn", () => noNewFailures(fails, settle.prebootDispatchSettlesWithoutSpawn));
caseEnd();

caseBegin("late-red-on-settled-stem-is-pending", "hooks/workflow-run-tests/dispatch-outcome.js");
test("late-red-on-settled-stem-is-pending", () => noNewFailures(fails, late.lateRedOnSettledStemIsPending));
caseEnd();

caseBegin("late-green-on-settled-stem-is-consumed-only", "hooks/workflow-run-tests/dispatch-outcome.js");
test("late-green-on-settled-stem-is-consumed-only", () => noNewFailures(fails, late.lateGreenOnSettledStemIsConsumedOnly));
caseEnd();

caseBegin("late-untrusted-on-settled-stem-is-not-ingested", "hooks/workflow-run-tests/dispatch-outcome.js");
test("late-untrusted-on-settled-stem-is-not-ingested", () => noNewFailures(fails, late.lateUntrustedOnSettledStemIsNotIngested));
caseEnd();

caseBegin("late-worker-fail-with-green-numbers-is-pending", "hooks/workflow-run-tests/dispatch-outcome.js");
test("late-worker-fail-with-green-numbers-is-pending", () => noNewFailures(fails, late.lateWorkerFailWithGreenNumbersIsPending));
caseEnd();

caseBegin("pre-settle-green-does-not-complete", "hooks/workflow-run-tests/dispatch-outcome.js");
test("pre-settle-green-does-not-complete", () => noNewFailures(fails, late.preSettleGreenDoesNotComplete));
caseEnd();

caseBegin("pre-settle-red-survives-other-path-green", "hooks/workflow-run-tests/dispatch-outcome.js");
test("pre-settle-red-survives-other-path-green", () => noNewFailures(fails, late.preSettleRedSurvivesOtherPathGreen));
caseEnd();

caseBegin("pre-settle-pass-does-not-clear-pre-settle-failure", "hooks/workflow-run-tests/dispatch-outcome.js");
test("pre-settle-pass-does-not-clear-pre-settle-failure", () => noNewFailures(fails, late.preSettlePassDoesNotClearPreSettleFailure));
caseEnd();

caseBegin("post-settle-path-green-completes", "hooks/workflow-run-tests/dispatch-outcome.js");
test("post-settle-path-green-completes", () => noNewFailures(fails, late.postSettlePathGreenCompletes));
caseEnd();

caseBegin("late-green-after-red-and-tree-change", "hooks/workflow-run-tests/dispatch-outcome.js");
test("late-green-after-red-and-tree-change", () => noNewFailures(fails, late.lateGreenAfterRedAndTreeChange));
caseEnd();

caseBegin("file-failure-survives-non-ingesting-call", "hooks/workflow-run-tests/dispatch-outcome.js");
test("file-failure-survives-non-ingesting-call", () => noNewFailures(fails, late.fileFailureSurvivesNonIngestingCall));
caseEnd();

caseBegin("kept-file-failure-is-not-grantable-after-settlement", "bin/workflow/lib/run-tests-baseline-evidence/preconditions.js");
test("kept-file-failure-is-not-grantable-after-settlement", () => noNewFailures(fails, late.keptFileFailureIsNotGrantableAfterSettlement));
caseEnd();

caseBegin("stdout-failure-is-demoted-while-dispatch-unsettled", "hooks/workflow-run-tests/dispatch-outcome.js");
test("stdout-failure-is-demoted-while-dispatch-unsettled", () => noNewFailures(fails, late.stdoutFailureIsDemotedWhileDispatchUnsettled));
caseEnd();

caseBegin("late-full-part-does-not-rebuild", "hooks/workflow-run-tests/run-parts.js");
test("late-full-part-does-not-rebuild", () => noNewFailures(fails, derive.lateFullPartDoesNotRebuild));
caseEnd();

caseBegin("late-path-part-does-not-clear", "hooks/workflow-run-tests/run-parts.js");
test("late-path-part-does-not-clear", () => noNewFailures(fails, derive.latePathPartDoesNotClear));
caseEnd();

caseBegin("four-states-and-grantable", "hooks/workflow-state/dispatch-settlement.js");
test("four-states-and-grantable", () => noNewFailures(fails, derive.fourStatesAndGrantable));
caseEnd();

caseBegin("precondition-refuses-no-grant-source", "bin/workflow/lib/run-tests-baseline-evidence/preconditions.js");
test("precondition-refuses-no-grant-source", () => noNewFailures(fails, derive.preconditionRefusesNoGrantSource));
caseEnd();
