"use strict";
// tests/skills/feature-3331-drivers-workflow-run-tests.js
// Tests: skills/run-tests/scripts/run-tests-driver.js, skills/run-tests/scripts/run-tests-driver
// Tags: TL2, run-tests, skill-driver, directive-output, test-selection, merge-base, calibration, baseline, worker-dispatch, scope:issue-specific, issue-3331
// TL3 gap (what this test does NOT catch):
// - a real calibration, and a real test-runner run between the printed dispatch and the status read back
// - the hook that ingests the evidence of that run, and the Tier 2 judgment, which belongs to the model
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { after } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { makeRunTests } = require("./feature-3331-drivers-workflow/run-tests-kit");

// Assumed points: start | merge-base --result <sha>|HEAD|abort | select --input {tests} (the Tier 2 additions) |
// empty --result skip|all|specify | calibrate --result calibrate|defer|verify | settle --result <status of the
// worker, or absent|untrusted|scan-failed of a background outcome> | baseline --result <exit of
// bin/run-tests-baseline> | dispatch (a new payload of the same selection). RUN lines that dispatch hand over a
// payload the driver published with the real bin/worker-dispatch-payload.
const K = makeRunTests();
after(K.W.cleanup);
const select = require("./feature-3331-drivers-workflow-run-tests/select-cases")(K);
const settle = require("./feature-3331-drivers-workflow-run-tests/settle-cases")(K);

caseBegin("run-tests-start", "skills/run-tests/scripts/run-tests-driver.js");
select.start();
caseEnd();

caseBegin("run-tests-merge-base-choice", "skills/run-tests/scripts/run-tests-driver.js");
select.mergeBaseChoice();
caseEnd();

caseBegin("run-tests-tier-2", "skills/run-tests/scripts/run-tests-driver.js");
select.tier2();
caseEnd();

caseBegin("run-tests-empty-selection", "skills/run-tests/scripts/run-tests-driver.js");
select.emptySelection();
caseEnd();

caseBegin("run-tests-calibrate", "skills/run-tests/scripts/run-tests-driver.js");
select.calibrate();
caseEnd();

caseBegin("run-tests-settle", "skills/run-tests/scripts/run-tests-driver.js");
settle.settle();
caseEnd();

caseBegin("run-tests-baseline", "skills/run-tests/scripts/run-tests-driver.js");
settle.baseline();
caseEnd();

caseBegin("run-tests-dispatch-again", "skills/run-tests/scripts/run-tests-driver.js");
settle.dispatchAgain();
caseEnd();

caseBegin("run-tests-driver-common", "skills/run-tests/scripts/run-tests-driver.js");
settle.driverCommon();
caseEnd();
