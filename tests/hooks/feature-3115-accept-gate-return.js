#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline, commit-gate, accept-sentinel, scope:issue-specific, issue-3115, dup-group-keep:time-hard-limit
// #3115: how a commit the gate refused gets through again, by rerunning the named tests alone.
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
const RETURN = require("./feature-3115-accept-gate-return/gate-return")({ test, X, K });

caseBegin("gate-refusal-returns-by-rerunning-the-named-test", "hooks/workflow-gate/run-tests-approval-checker.js");
RETURN.staleBinding();
caseEnd();

caseBegin("gate-refuses-when-the-block-row-is-gone", "hooks/workflow-gate/run-tests-approval-checker.js");
RETURN.blockRowLost();
caseEnd();

caseBegin("gate-refuses-an-unreadable-accept-record", "hooks/workflow-gate/run-tests-approval-checker.js");
RETURN.unreadable();
caseEnd();

caseBegin("gate-refusal-leaves-out-a-deleted-test", "hooks/workflow-gate/run-tests-approval-checker.js");
RETURN.deletedTest();
caseEnd();
