#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/record-run.js, bin/workflow/lib/run-tests-baseline-evidence/approval.js, bin/workflow/lib/run-tests-baseline-evidence/accept-carry.js
// Tags: TL2, run-tests, run-parts, baseline, accept-sentinel, legacy, scope:issue-specific, issue-3115
// #3115: what a later run does to an accept, recorded in the current form (carry) or the old one (legacy).
// TL3 gap (what this test does NOT catch):
// - The user answering the permission prompt of the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });

const K = require("./feature-3115-accept-carry/carry-kit")(X);
const CARRY = require("./feature-3115-accept-carry/carry")({ test, X, K });
const LEGACY = require("./feature-3115-accept-carry/legacy")({ test, X, K });

caseBegin("accept-survives-an-unrelated-pass", "hooks/workflow-run-tests/record-run.js");
CARRY.unrelatedPass();
caseEnd();

caseBegin("accept-follows-its-own-test-result", "hooks/workflow-run-tests/record-run.js");
CARRY.ownResult();
caseEnd();

caseBegin("accept-survives-a-skip", "hooks/workflow-run-tests/record-run.js");
CARRY.skipped();
caseEnd();

caseBegin("accept-restored-after-a-full-run", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
CARRY.restored();
caseEnd();

caseBegin("changed-failure-in-a-full-run-ends-the-accept", "bin/workflow/lib/run-tests-baseline-evidence/accept-carry.js");
CARRY.changed();
caseEnd();

caseBegin("unreadable-accept-reopens-the-failure", "hooks/workflow-run-tests/record-run.js");
CARRY.unreadable();
caseEnd();

caseBegin("reset-clears-the-accept-records", "hooks/workflow-run-tests/record-run.js");
CARRY.reset();
caseEnd();

caseBegin("legacy-accept-survives-an-unrelated-pass", "hooks/workflow-run-tests/record-run.js");
LEGACY.kept();
caseEnd();

caseBegin("legacy-accept-survives-an-unsettled-dispatch", "hooks/workflow-run-tests/record-run.js");
LEGACY.unsettled();
caseEnd();

caseBegin("legacy-unrunnable-accept-covers-only-its-own-part", "hooks/workflow-run-tests/record-run.js");
LEGACY.notCovered();
caseEnd();
