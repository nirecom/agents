#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/record-run.js, hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, run-tests, run-parts, unrunnable, late-dispatch, accept-sentinel, scope:issue-specific, issue-3115, dup-group-keep:time-hard-limit
// #3115: what a late run and an UNRUNNABLE test do to an accept and to the open factors.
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
const LATE = require("./feature-3115-accept-late/late")({ test, X, K });
const UNRUN = require("./feature-3115-accept-late/unrunnable")({ test, X, K });

caseBegin("late-same-shortage-changes-nothing", "hooks/workflow-run-tests/record-run.js");
LATE.sameMissing();
caseEnd();

caseBegin("late-other-shortage-adds-a-factor", "hooks/workflow-run-tests/record-run.js");
LATE.otherMissing();
caseEnd();

caseBegin("late-run-closes-nothing", "hooks/workflow-run-tests/record-run.js");
LATE.closesNothing();
caseEnd();

caseBegin("late-failure-adds", "hooks/workflow-run-tests/record-run.js");
LATE.failureAdds();
caseEnd();

caseBegin("unrunnable-counted-once-per-test", "hooks/workflow-run-tests/record-run.js");
UNRUN.once();
caseEnd();

caseBegin("unrunnable-closes-only-by-its-own-run", "hooks/workflow-run-tests/record-run.js");
UNRUN.rerunAfterInstall();
caseEnd();

caseBegin("unrunnable-accept-follows-the-shortage", "hooks/workflow-run-tests/record-run.js");
UNRUN.sameShortage();
caseEnd();

caseBegin("unrunnable-of-an-earlier-part-is-acceptable", "hooks/workflow-mark/run-tests-accept-handler.js");
UNRUN.earlierPart();
caseEnd();

caseBegin("missing-file-or-earlier-unnamed-unrunnable-is-refused", "hooks/workflow-mark/run-tests-accept-handler.js");
UNRUN.notAcceptable();
caseEnd();
