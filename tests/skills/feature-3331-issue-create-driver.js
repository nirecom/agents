"use strict";
// tests/skills/feature-3331-issue-create-driver.js
// Tests: skills/issue-create/scripts/issue-create-driver.js, skills/issue-create/scripts/issue-create-driver
// Tags: TL2, issue-create, skill-driver, directive-output, filing-approval, confirm-gate, scope:issue-specific, issue-3331
// #3331: /issue-create up to the confirm gate (IC-a..IC-h of the plan) as driver output; IC-i..IC-o are in the -filing file.
// TL3 gap (what this test does NOT catch):
// - A live session showing the dialogs and launching the survey worker from the printed prompt.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { after } = require("node:test");
const { makeIcWorld } = require("./feature-3331-issue-create-driver/world");

// Assumed API: --at <point> [--session <sid>] [--result <token>] [--input <file>]; the cwd is the caller's repo.
//   start   --input <request JSON> | --result run-issue-setup|skip-this-time (board question)
//   body    --result fix-now|template [--input <body>] | bypass; route --input <run-placement stdout> | --result answered
//   survey  --result failed|no_candidates|complete --input <artifact>; review --result revised --input <body>
//   gate    --result answered (item dialog); dispatch --result <exit code> --input <output>; record --input <stdout>
//           <output> is the dispatcher's stdout; when that is empty (a failure), its stderr, which can name an issue that exists
//   decide  --result agree|disagree [--input <rationale>] (model) | approved|reviewer|declined (user)
// The review step has its own points (see feature-3342-review-switch.js); here the Anthropic reviewer answers.
// The driver runs the gate and the confirm record itself; it prints placement, the reviewer launch, dialog,
// dispatch, fix-in-session and the notes record. Request keys: the fixtures of world.js.
const T = makeIcWorld();
after(T.cleanup);
const A = require("./feature-3331-issue-create-driver/start-to-survey")(T);
const B = require("./feature-3331-issue-create-driver/review-to-decide")(T);
const C = require("./feature-3331-issue-create-driver/dispatch-to-record")(T);

caseBegin("IC-a-board", "skills/issue-create/scripts/issue-create-driver.js");
A.board();
caseEnd();
caseBegin("IC-b-closes-notice", "skills/issue-create/scripts/issue-create-driver.js");
A.notice();
caseEnd();
caseBegin("IC-c-body-schema", "skills/issue-create/scripts/issue-create-driver.js");
A.body();
caseEnd();
caseBegin("IC-d-routes", "skills/issue-create/scripts/issue-create-driver.js");
A.routes();
caseEnd();
caseBegin("IC-e-placement", "skills/issue-create/scripts/issue-create-driver.js");
A.placement();
caseEnd();
caseBegin("IC-f-survey-result", "skills/issue-create/scripts/issue-create-driver.js");
A.surveyResult();
caseEnd();
caseBegin("IC-g-changes-unmet", "skills/issue-create/scripts/issue-create-driver.js");
B.changesUnmet();
caseEnd();
caseBegin("IC-h-gate", "skills/issue-create/scripts/issue-create-driver.js");
B.gate();
caseEnd();
caseBegin("IC-common-arguments-and-state", "skills/issue-create/scripts/issue-create-driver.js");
C.common();
caseEnd();
