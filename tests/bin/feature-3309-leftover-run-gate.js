"use strict";
// Tests: bin/workflow/lib/next-step/leftover-run.js, bin/workflow/lib/next-step/gate-mode.js, bin/lib/skill-driver/step-gate.js, bin/workflow/lib/next-step/pm-audit-route.js, hooks/lib/pre-confirm-audit.js
// Tags: TL2, scope:issue-specific, issue-3309, pm-session, pre-confirm-audit, next-step-gate, supervisor-audit
// #3309: while a plan audit run still waits for its PM, `next-step --gate` is the one place that says what to do
// next, also after the plan was approved and at user_verification, where the gate answered none.
// TL3 gap (what this test does NOT catch):
// - the real PM owner chain: the owner lookup is stubbed here
// - a live model following GATE_HINT, asking the question and echoing the acceptance sentinel
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } =require("node:test");

delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.WORKFLOW_SESSION_ID;
const restore = isolate();
after(() => { restore(); });
const Rows = require("./feature-3309-leftover-run-gate/rows");
const Order = require("./feature-3309-leftover-run-gate/order");
const Answers = require("./feature-3309-leftover-run-gate/answers");

caseBegin("row-1-keeps-waiting-for-the-assigned-pm", "bin/workflow/lib/next-step/leftover-run.js");
Rows.registerWait();
caseEnd();

caseBegin("row-2-asks-for-the-destination", "bin/workflow/lib/next-step/pm-audit-route.js");
Rows.registerAsk();
caseEnd();

caseBegin("rows-3-and-4-block-without-arming", "bin/workflow/lib/next-step/leftover-run.js");
Rows.registerBlock();
caseEnd();

caseBegin("rows-5-and-6-replace-the-run", "bin/workflow/lib/next-step/leftover-run.js");
Rows.registerReplace();
caseEnd();

caseBegin("rows-keep-their-order-with-and-without-a-route", "bin/workflow/lib/next-step/leftover-run.js");
Order.registerOrder();
caseEnd();

caseBegin("every-place-and-stage-of-a-leftover-run", "bin/workflow/lib/next-step/gate-mode.js");
Order.registerPlaces();
Order.registerStages();
caseEnd();

caseBegin("answers-that-come-before-a-leftover-run", "bin/workflow/lib/next-step/gate-mode.js");
Order.registerBefore();
caseEnd();

caseBegin("picked-pm-does-not-ask-again","bin/workflow/lib/next-step/pm-audit-route.js");
Answers.registerPick();
caseEnd();

caseBegin("end-of-the-wait-returns-to-the-stopped-command", "bin/workflow/lib/next-step/gate-mode.js");
Answers.registerEnd();
caseEnd();

caseBegin("sessions-without-a-waiting-run-are-unchanged", "bin/workflow/lib/next-step/gate-mode.js");
Answers.registerUntouched();
caseEnd();

caseBegin("readers-of-the-gate-answer", "bin/lib/skill-driver/step-gate.js");
Answers.registerReaders();
caseEnd();
