#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/dispatch-abandon-handler.js, hooks/lib/sentinel-patterns.js, hooks/workflow-mark.js, hooks/workflow-run-tests/demotion.js, hooks/workflow-run-tests.js, hooks/workflow-run-tests/dispatch-outcome.js, settings.json, hooks/lib/plans-artifact-registry.json, skills/run-tests/SKILL.md
// Tags: TL2, hooks, run-tests, sentinel, workflow-mark, dispatch-outcome, approval, scope:issue-specific
// #3119: WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED settles unsettled dispatches the user
// gives up on (owner not alive, no trusted outcome); it never completes run_tests, and every
// unsettled-dispatch demotion names the stems and the sentinel. Parts: fix-3119-abandon-sentinel/.
// TL3 gap (what this test does NOT catch):
// - the user answering the settings.json ask prompt for the sentinel in a live session
//   (TL3-hook-dispatch-abandoned-accepted.js shows the host holds the echo; approving it stays manual).

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f3119-abandon-sentinel");
// input_version resolves its merge base against the protected branches; pin them.
process.env.DEFAULT_BRANCHES = "main,master";
const handler = require("./fix-3119-abandon-sentinel/handler");
const wiring = require("./fix-3119-abandon-sentinel/wiring");
const race = require("./fix-3119-abandon-sentinel/race");

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

caseBegin("accepts-several-stems", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("accepts-several-stems", () => noNewFailures(fails, handler.acceptsSeveralStems));
caseEnd();

caseBegin("accepts-the-latest-stem", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("accepts-the-latest-stem", () => noNewFailures(fails, handler.acceptsTheLatestStem));
caseEnd();

caseBegin("refuses-alive-owner-and-writes-none", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("refuses-alive-owner-and-writes-none", () => noNewFailures(fails, handler.refusesAliveOwnerAndWritesNone));
caseEnd();

caseBegin("accepts-unknown-and-expired-owners", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("accepts-unknown-and-expired-owners", () => noNewFailures(fails, handler.acceptsUnknownAndExpiredOwners));
caseEnd();

caseBegin("refuses-nonexistent-stem-and-writes-none", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("refuses-nonexistent-stem-and-writes-none", () => noNewFailures(fails, handler.refusesNonexistentStem));
caseEnd();

caseBegin("accepts-dead-owner", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("accepts-dead-owner", () => noNewFailures(fails, handler.acceptsDeadOwner));
caseEnd();

caseBegin("refuses-trusted-outcome-and-settled-stems", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("refuses-trusted-outcome-and-settled-stems", () => noNewFailures(fails, handler.refusesTrustedOutcomeAndSettledStems));
caseEnd();

caseBegin("untrusted-outcome-is-consumed", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("untrusted-outcome-is-consumed", () => noNewFailures(fails, handler.untrustedOutcomeIsConsumed));
caseEnd();

caseBegin("accepts-accumulate", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("accepts-accumulate", () => noNewFailures(fails, handler.acceptsAccumulate));
caseEnd();

caseBegin("refuses-short-reason-and-malformed", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("refuses-short-reason-and-malformed", () => noNewFailures(fails, handler.refusesShortReasonAndMalformed));
caseEnd();

caseBegin("resend-adds-nothing", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("resend-adds-nothing", () => noNewFailures(fails, handler.resendAddsNothing));
caseEnd();

caseBegin("resend-after-crash-before-marker", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("resend-after-crash-before-marker", () => noNewFailures(fails, handler.resendAfterCrashBeforeMarker));
caseEnd();

caseBegin("resend-after-crash-keeps-other-stems", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("resend-after-crash-keeps-other-stems", () => noNewFailures(fails, handler.resendAfterCrashKeepsOtherStems));
caseEnd();

caseBegin("resend-after-crash-before-ingested", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("resend-after-crash-before-ingested", () => noNewFailures(fails, handler.resendAfterCrashBeforeIngested));
caseEnd();

caseBegin("red-after-recheck-is-ingested", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("red-after-recheck-is-ingested", () => noNewFailures(fails, race.redAfterRecheckIsIngested));
caseEnd();

caseBegin("red-after-read-is-ingested", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("red-after-read-is-ingested", () => noNewFailures(fails, race.redAfterReadIsIngested));
caseEnd();

caseBegin("sentinel-patterns-table", "hooks/lib/sentinel-patterns.js");
test("sentinel-patterns-table", () => noNewFailures(fails, wiring.sentinelPatterns));
caseEnd();

caseBegin("ask-rule-and-registry", "settings.json");
test("ask-rule-and-registry", () => noNewFailures(fails, wiring.askRuleAndRegistry));
caseEnd();

caseBegin("workflow-mark-dispatches-the-sentinel", "hooks/workflow-mark.js");
test("workflow-mark-dispatches-the-sentinel", () => noNewFailures(fails, wiring.workflowMarkDispatches));
caseEnd();

caseBegin("demotion-message-names-every-stem", "hooks/workflow-run-tests/demotion.js");
test("demotion-message-names-every-stem", () => noNewFailures(fails, wiring.demotionMessageNamesEveryStem));
caseEnd();

caseBegin("file-route-demotion-names-every-stem", "hooks/workflow-run-tests/dispatch-outcome.js");
test("file-route-demotion-names-every-stem", () => noNewFailures(fails, wiring.fileRouteDemotionNamesEveryStem));
caseEnd();

caseBegin("stdout-route-names-every-stem", "hooks/workflow-run-tests.js");
test("stdout-route-names-every-stem", () => noNewFailures(fails, wiring.stdoutRouteNamesEveryStem));
caseEnd();

caseBegin("rnt9-points-at-the-demotion-message", "skills/run-tests/SKILL.md");
test("rnt9-points-at-the-demotion-message", () => noNewFailures(fails, wiring.rnt9PointsAtDemotionMessage));
caseEnd();
