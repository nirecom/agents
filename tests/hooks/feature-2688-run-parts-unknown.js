#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific, issue-3115
// #2688 T7, split from feature-2688-run-parts.js for the time budget: a selection the run's own
// evidence cannot prove is "unknown"; parts merge whatever their input_version (#3115); and what
// run_tests needs to complete, the MAX_PARTS window included. Parts live in feature-2688-run-parts/.

// TL3 gap (what this test does NOT catch):
// - Claude Code itself delivering the PostToolUse call; the hook's input JSON is built by the test.
// - A real run-all.sh or worker writing the results; the run output is written out by hand.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f2688-run-parts-unknown");
// input_version resolves its merge base against the protected branches; pin them.
process.env.DEFAULT_BRANCHES = "main,master";
const unknown = require("./feature-2688-run-parts/unknown");
const version = require("./feature-2688-run-parts/version");
const complete = require("./feature-2688-run-parts/complete");
const cap = require("./feature-2688-run-parts/cap");

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

caseBegin("count-mismatch-selection-is-unknown", "hooks/workflow-run-tests/run-parts.js");
test("count-mismatch-selection-is-unknown", () => noNewFailures(fails, unknown.countMismatchIsUnknown));
caseEnd();

caseBegin("flag-or-directory-selection-is-unknown", "hooks/workflow-run-tests/run-parts.js");
test("flag-or-directory-selection-is-unknown", () => noNewFailures(fails, unknown.flagOrDirectoryArgumentIsUnknown));
caseEnd();

caseBegin("failing-outside-selection-is-unknown", "hooks/workflow-run-tests/run-parts.js");
test("failing-outside-selection-is-unknown", () => noNewFailures(fails, unknown.failingOutsideSelectionIsUnknown));
caseEnd();

caseBegin("stdout-route-path-without-result-line-is-unknown", "hooks/workflow-run-tests.js");
test("stdout-route-path-without-result-line-is-unknown", () => noNewFailures(fails, unknown.stdoutPathWithoutLineIsUnknown));
caseEnd();

caseBegin("input-version-mismatch-keeps-the-older-part", "hooks/workflow-run-tests/run-parts.js");
test("input-version-mismatch-keeps-the-older-part", () => noNewFailures(fails, version.versionMismatchKeepsTheOlderPart));
caseEnd();

caseBegin("null-input-version-still-merges", "hooks/workflow-run-tests/run-parts.js");
test("null-input-version-still-merges", () => noNewFailures(fails, version.nullVersionStillMerges));
caseEnd();

caseBegin("first-unproven-green-waits-for-a-green-partial-run", "hooks/workflow-run-tests/record-run.js");
test("first-unproven-green-waits-for-a-green-partial-run", () => noNewFailures(fails, complete.firstUnprovenGreenWaits));
caseEnd();

caseBegin("skip-only-run-does-not-complete", "hooks/workflow-run-tests/record-run.js");
test("skip-only-run-does-not-complete", () => noNewFailures(fails, complete.skipOnlyRunDoesNotComplete));
caseEnd();

caseBegin("unfinished-write-tests-does-not-complete", "hooks/workflow-run-tests/record-run.js");
test("unfinished-write-tests-does-not-complete", () => noNewFailures(fails, complete.writeTestsUnfinishedDoesNotComplete));
caseEnd();

caseBegin("enumerated-unknown-closes-on-the-next-green-run", "hooks/workflow-run-tests/run-parts.js");
test("enumerated-unknown-closes-on-the-next-green-run", () => noNewFailures(fails, complete.enumeratedUnknownClosesOnTheNextGreen));
caseEnd();

caseBegin("only-a-green-run-closes-an-enumerated-unknown", "hooks/workflow-run-tests/run-parts.js");
test("only-a-green-run-closes-an-enumerated-unknown", () => noNewFailures(fails, complete.onlyAGreenRunClosesTheUnknown));
caseEnd();

caseBegin("unlisted-unknown-needs-a-full-run", "hooks/workflow-run-tests/run-parts.js");
test("unlisted-unknown-needs-a-full-run", () => noNewFailures(fails, complete.unlistedUnknownNeedsAFullRun));
caseEnd();

caseBegin("closed-parts-leave-the-window-first", "hooks/workflow-run-tests/run-parts.js");
test("closed-parts-leave-the-window-first", () => noNewFailures(fails, cap.closedPartsLeaveFirst));
caseEnd();

caseBegin("window-of-open-parts-is-truncated", "hooks/workflow-run-tests/run-parts.js");
test("window-of-open-parts-is-truncated", () => noNewFailures(fails, cap.allOpenIsTruncated));
caseEnd();

caseBegin("accepted-failure-survives-the-window-cap", "hooks/workflow-run-tests/run-parts.js");
test("accepted-failure-survives-the-window-cap", () => noNewFailures(fails, cap.acceptedFailureSurvivesTheCap));
caseEnd();
