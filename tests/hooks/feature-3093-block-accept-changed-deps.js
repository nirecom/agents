#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline, commit-gate, scope, digest, in-process, scope:issue-specific, issue-3093, dup-group-keep:time-hard-limit
// #3093 S10: the commit gate refuses once a dependency of an accepted row changed. The other gate cases run in
// feature-3093-block-accept.js; this group is a file of its own to keep both inside the test-time budget.
// TL3 gap (what this test does NOT catch):
// - The user answering the permission prompt of the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });

const GATE = require("./feature-3093-block-accept/gate")({ test, X });

caseBegin("gate-blocks-changed-deps", "hooks/workflow-gate/run-tests-approval-checker.js");
GATE.changedDeps();
caseEnd();
