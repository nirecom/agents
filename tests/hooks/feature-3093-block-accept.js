#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js, hooks/workflow-gate/run-tests-approval-checker.js, hooks/workflow-run-tests/record-run.js, bin/workflow/lib/run-tests-baseline-evidence/approval.js
// Tags: TL2, run-tests, baseline, accept-sentinel, commit-gate, scope, digest, in-process, scope:issue-specific, issue-3093
// #3093 S9-S11: block rows (unmatchable, scope inside / undeterminable) leave run_tests through the generic
// unrunnable exit; the approval is bound to scope and digest, re-computed by the commit gate at the current merge base.
// TL3 gap (what this test does NOT catch):
// - The user answering the permission prompt of the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });

const ACC = require("./feature-3093-block-accept/accept")({ test, X });
const GATE = require("./feature-3093-block-accept/gate")({ test, X });
const APPROVAL = require("./feature-3093-block-accept/approval")({ test, X });

caseBegin("block-rows-only-accept", "hooks/workflow-mark/run-tests-accept-handler.js");
ACC.accepts();
caseEnd();

caseBegin("block-accept-refusals", "hooks/workflow-mark/run-tests-accept-handler.js");
ACC.refusals();
caseEnd();

caseBegin("gate-passes-unchanged-scope", "hooks/workflow-gate/run-tests-approval-checker.js");
GATE.passes();
caseEnd();

caseBegin("gate-blocks-changed-deps", "hooks/workflow-gate/run-tests-approval-checker.js");
GATE.changedDeps();
caseEnd();

caseBegin("gate-blocks-merge-base-scope-flip", "hooks/workflow-gate/run-tests-approval-checker.js");
GATE.mergeBaseFlip();
caseEnd();

caseBegin("gate-blocks-unverifiable", "hooks/workflow-gate/run-tests-approval-checker.js");
GATE.unverifiable();
caseEnd();

caseBegin("legacy-unobserved-state", "hooks/workflow-run-tests/record-run.js");
GATE.legacy();
caseEnd();

caseBegin("approval-block-and-bound-rows", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
APPROVAL.rowSets();
caseEnd();

caseBegin("approval-stale-binding", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
APPROVAL.staleBinding();
caseEnd();
