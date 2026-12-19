#!/usr/bin/env node
"use strict";
// Tests: hooks/gate-reset-from-sentinel.js, hooks/gate-reset-from-sentinel/decide.js, hooks/gate-reset-from-sentinel/judge.js, hooks/workflow-mark/reset-handler.js, hooks/workflow-mark/reset-handler/upstream-b.js, hooks/workflow-state/upstream-b
// Tags: TL2, upstream-inconsistency, upstream-b, b-record, reset-from, pretooluse, confirm-flag, step-reentry, fail-closed, table-driven, scope:issue-specific, pwsh-not-required, issue-3038, review-cycle, reentry-limit
// #3170 S5 (user decision 2026-11-30): with a CONFIRM_* flag on, RESET_FROM_<target> skips the structural
// ask only when the target is the earliest return step E of the latest run's unconsumed B records; the
// handler re-checks that record, stamps upstream_b_seq on the reset event, and applies nothing when it
// has turned invalid. The reentry-limit ask stays; decisions.tsv alone is never a B record.
// TL3 gap: the real PreToolUse -> Allow -> PostToolUse sequence of claude -p (one tool_use_id shared by
// the gate and the handler) is simulated by calling both with the same id.

const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const G = require("./feature-3170-b-reset-gate/fixture");
const C = require("./feature-3170-b-reset-gate/cases");
after(() => { G.E.cleanup(); restore(); });

caseBegin("every-format-return-step-pair", "hooks/gate-reset-from-sentinel.js");
test("every format x return step: a valid B record skips the structural ask and the reset consumes it", () => C.everyPair());
caseEnd();

caseBegin("user-decision-earliest-return-step", "hooks/gate-reset-from-sentinel.js");
test("C1 -> outline, C2 -> clarify_intent: only clarify_intent skips; after it, the run asks for any target", () => C.userDecisionExample());
test("two records of one run to the same step: the latest is consumed", () => C.latestOfTargetIsReturned());
caseEnd();

caseBegin("one-broken-condition-keeps-the-ask", "hooks/gate-reset-from-sentinel.js");
test("(1) newer row / older cycle, (3) target mismatch, (4) consumed: each alone keeps the structural ask", () => C.oneBreakKeepsAsk());
test("an older run's record fails (1) while the latest run's record still skips", () => C.runsAreSeparate());
caseEnd();

caseBegin("reentry-limit-still-asks", "hooks/gate-reset-from-sentinel.js");
test("a valid B record at the reentry limit still yields the reentry_ask", () => C.limitStillAsks());
test("a CONFIRM_* flag on with no B record at the limit is a limit decision, not a plain ask (#3038)", () => C.limitWithoutRecord());
caseEnd();

caseBegin("inherit-expires-upstream-record", "hooks/gate-reset-from-sentinel.js");
test("a session-inherit clear of the review step expires the upstream B record: the reset asks (#3249)", () => C.inheritExpiresRecord());
caseEnd();

caseBegin("handler-fails-closed", "hooks/workflow-mark/reset-handler.js");
test("a record invalidated between the gate and the handler: the reset is not applied", () => C.handlerFailsClosed());
caseEnd();

caseBegin("pm-planner-objection-approved-round", "hooks/gate-reset-from-sentinel.js");
test("PM (i): a planner-objection record of an APPROVED round skips the ask", () => C.plannerObjectionApproved());
caseEnd();

caseBegin("pm-decisions-tsv-not-a-record", "hooks/gate-reset-from-sentinel.js");
test("PM (ii): decisions.tsv A/B rows without an upstream_b_choice event still ask", () => C.decisionsTsvIsNotARecord());
caseEnd();

caseBegin("regression-no-record", "hooks/workflow-mark/reset-handler.js");
test("no record: flags off allow and apply; a flag on asks and the user-approved call applies", () => C.regressionNoRecord());
caseEnd();

caseBegin("real-recorder-to-reset", "hooks/workflow-mark/reset-handler/upstream-b.js");
test("a real recorded B answer: reset to E skips the ask, carries upstream_b_seq, and a second reset to E asks", () => C.realRecorderToReset());
caseEnd();

// #3193 D7: the fault cases, with the gate under a Module._load preload (./feature-3170-b-reset-gate/preload.js).
const FAULT = require("./feature-3170-b-reset-gate/fault");

caseBegin("fault-load-failure-asks", "hooks/gate-reset-from-sentinel.js");
test("reentry/reason-block or ./decide failing to load answers ask instead of allow", () => FAULT.loadFailureAsks());
caseEnd();

caseBegin("fault-decide-throw-asks", "hooks/gate-reset-from-sentinel/decide.js");
test("a throw inside decideReset asks with decide-failed; decideReset itself throwing asks with judge-failed", () => FAULT.decideThrowAsks());
caseEnd();

caseBegin("fault-thrown-message-hidden", "hooks/gate-reset-from-sentinel/decide.js");
test("the thrown message is not shown in the ask text", () => FAULT.thrownMessageHidden());
caseEnd();

caseBegin("fault-load-failure-hides-message-and-path", "hooks/gate-reset-from-sentinel.js");
test("a load failure shows neither the error message nor the module path", () => FAULT.loadFailureHidesMessageAndPath());
caseEnd();

caseBegin("fault-leading-control-chars-blanked", "hooks/gate-reset-from-sentinel.js");
test("leading control characters of the reason become spaces in the ask text", () => FAULT.controlCharsBlanked());
caseEnd();
