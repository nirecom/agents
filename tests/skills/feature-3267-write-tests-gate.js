"use strict";
// tests/skills/feature-3267-write-tests-gate.js
// Tests: skills/write-tests/scripts/write-tests-driver.js, skills/write-tests/scripts/write-tests-driver/finish.js, skills/review-tests/scripts/gate.js, skills/review-tests/scripts/gate/accepted-gaps.js, skills/write-tests/scripts/write-tests-driver/plan.js
// Tags: TL2, write-tests, review-tests, completion, run-line, accepted-gap, heavy-test, scope:issue-specific, issue-3267, skill-driver, directive-output, case-plan, test-destination, gate, issue-3331, write-constraints, issue-2101
// The write-tests driver from start to Completion (#3331), whose review-tests gate stops on a HIGH until the user accepts the gap (#3267 S18).
// TL3 gap (what this test does NOT catch):
// - a live session that launches the test-writer, answers the ask_user and runs the accept command
// - the skill stopping by itself at the first failed RUN line
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { after } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");

// The one advance command as text; the real-gate cases compare the printed line with it.
const ADVANCE = 'node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step write_tests --complete --next';
const realGate = require("./feature-3267-write-tests-gate/real-gate-cases")({ advance: ADVANCE });
const flow = require("./feature-3267-write-tests-gate/flow-cases")();
after(() => {
  flow.cleanup();
  realGate.cleanup();
});

caseBegin("driver-stops-on-gate-high", "skills/write-tests/scripts/write-tests-driver.js");
realGate.driverStops();
caseEnd();

caseBegin("accept-gap-records-and-demotes", "skills/review-tests/scripts/gate/accepted-gaps.js");
realGate.acceptGap();
caseEnd();

caseBegin("driver-passes-accepted-key", "skills/write-tests/scripts/write-tests-driver.js");
realGate.acceptedKey();
caseEnd();

caseBegin("write-tests-facts", "skills/write-tests/scripts/write-tests-driver.js");
flow.facts();
caseEnd();

caseBegin("write-tests-destinations", "skills/write-tests/scripts/write-tests-driver.js");
flow.destinations();
caseEnd();

caseBegin("write-tests-case-plan-approve", "skills/write-tests/scripts/write-tests-driver.js");
flow.casePlanApprove();
caseEnd();

caseBegin("write-tests-model", "skills/write-tests/scripts/write-tests-driver.js");
flow.model();
caseEnd();

caseBegin("write-tests-gate", "skills/write-tests/scripts/write-tests-driver.js");
flow.gate();
caseEnd();

caseBegin("write-tests-completion", "skills/write-tests/scripts/write-tests-driver.js");
flow.completion();
caseEnd();

caseBegin("write-tests-driver-common", "skills/write-tests/scripts/write-tests-driver.js");
flow.driverCommon();
caseEnd();
