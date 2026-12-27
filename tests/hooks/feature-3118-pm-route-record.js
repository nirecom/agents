"use strict";
// Tests: bin/lib/pm-destination.js, bin/workflow/lib/next-step/pm-audit-route.js, hooks/lib/pm-review-writer.js, hooks/lib/pre-confirm-audit.js
// Tags: TL2, scope:issue-specific, issue-3118, pm-session, pm-review, pre-confirm-audit, next-step-gate
// #3118: the plan stage gate and bin/pm-destination read one record of the chosen PM. Only the user's choice writes it;
// a choice for this run alone marks the run's destination finding, and --audit-run follows the mark.
// Case bodies: ./feature-3118-pm-route-record/.
// TL3 gap (what this test does NOT catch):
// - a live model asking the two questions on one screen and passing both answers on;
// - the real owner chain on a forge (the owner lookup is stubbed at ownersOf);
// - a PM hand-over between two live sessions while a marked run waits for its verdict.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const D = require("./feature-2853-pre-confirm-audit/driver");
const PR = require("./feature-2853-pre-confirm-audit/pm-route-cases");
const P = require("./feature-3144-pm-review-writer/fixture");
const C = require("./feature-3118-pm-route-record/cases");
PR.fx();
require(P.PRELOAD).install();
after(() => { restore(); });

const ctx = { test, assert, D, PR, P };

caseBegin("run-only-mark", "hooks/lib/pm-review-writer.js");
C.registerMark(ctx);
caseEnd();

caseBegin("gate-records-the-choice", "bin/workflow/lib/next-step/pm-audit-route.js");
C.registerRecord(ctx);
caseEnd();

caseBegin("run-only-choice", "hooks/lib/pre-confirm-audit.js");
C.registerOnce(ctx);
caseEnd();

caseBegin("armed-run-hand-off", "bin/lib/pm-destination.js");
C.registerHandOff(ctx);
caseEnd();

caseBegin("ask-hint-two-questions", "bin/workflow/lib/next-step/pm-audit-route.js");
C.registerHint(ctx);
caseEnd();
