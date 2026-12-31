"use strict";
// tests/skills/feature-3331-issue-create-driver-filing.js
// Tests: skills/issue-create/scripts/issue-create-driver.js, skills/issue-create/scripts/issue-create-driver/filing.js, skills/issue-create/scripts/issue-create-driver/dispatch.js
// Tags: TL2, issue-create, skill-driver, directive-output, filing-approval, confirm-gate, scope:issue-specific, issue-3331
// #3331: /issue-create from the approval to the records after the filing (IC-i..IC-o of the plan) as driver output.
// TL3 gap (what this test does NOT catch):
// - The approval dialog shown to the user, the model following the printed directives, and a real issue filed on GitHub.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { after } = require("node:test");
const { makeIcWorld } = require("./feature-3331-issue-create-driver/world");

// The assumed API is written at the top of tests/skills/feature-3331-issue-create-driver.js.
const T = makeIcWorld();
after(T.cleanup);
const B = require("./feature-3331-issue-create-driver/review-to-decide")(T);
const C = require("./feature-3331-issue-create-driver/dispatch-to-record")(T);

caseBegin("IC-i-must-ask", "skills/issue-create/scripts/issue-create-driver.js");
B.mustAsk();
caseEnd();
caseBegin("IC-j-after-approval", "skills/issue-create/scripts/issue-create-driver.js");
B.approvals();
caseEnd();
caseBegin("IC-k-dispatch", "skills/issue-create/scripts/issue-create-driver.js");
C.dispatched();
C.unattached();
caseEnd();
caseBegin("IC-l-fix-in-session", "skills/issue-create/scripts/issue-create-driver.js");
B.fixInSession();
caseEnd();
caseBegin("IC-m-model-judgment", "skills/issue-create/scripts/issue-create-driver.js");
B.selfJudged();
caseEnd();
caseBegin("IC-n-reopen", "skills/issue-create/scripts/issue-create-driver.js");
C.reopened();
caseEnd();
caseBegin("IC-o-after-filing", "skills/issue-create/scripts/issue-create-driver.js");
C.recorded();
caseEnd();
