#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific
// #2688 T7, split from feature-2688-run-parts.js for the time budget: a selection the run's own
// evidence cannot prove is "unknown" and recorded alone, and parts recorded against another
// input_version never merge. Parts live in feature-2688-run-parts/.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f2688-run-parts-unknown");
// input_version resolves its merge base against the protected branches; pin them.
process.env.DEFAULT_BRANCHES = "main,master";
const unknown = require("./feature-2688-run-parts/unknown");
const version = require("./feature-2688-run-parts/version");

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

caseBegin("input-version-mismatch-drops-the-older-part", "hooks/workflow-run-tests/run-parts.js");
test("input-version-mismatch-drops-the-older-part", () => noNewFailures(fails, version.versionMismatchDropsTheOlderPart));
caseEnd();

caseBegin("null-input-version-merges-nothing", "hooks/workflow-run-tests/run-parts.js");
test("null-input-version-merges-nothing", () => noNewFailures(fails, version.nullVersionMergesNothing));
caseEnd();
