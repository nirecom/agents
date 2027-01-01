"use strict";
// The last D-OIS value is in front of every PM and of every decision to file an issue (#3383).
// Tests: hooks/lib/qcd-kpi/d-ois-line.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/pm-instructions/inject.js, hooks/lib/pm-instructions/parts.js, hooks/lib/cron-jobs/expected.js, bin/lib/filing-dialog.js
// Tags: TL1, TL2, qcd-kpi, d-ois, pm-instructions, filing-dialog, issue-3383, scope:issue-specific
// TL3 gap (what this test does NOT catch):
// - whether a live session shows the injected block, and whether the model reads the line before it files an issue
// - how a dialog whose first question carries one more line looks on screen
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const fixture = require("./feature-3383-d-ois-line/fixture");
const lines = require("./feature-3383-d-ois-line/line-cases");
const blocks = require("./feature-3383-d-ois-line/block-cases");
const parts = require("./feature-3383-d-ois-line/parts-cases");
const dialogs = require("./feature-3383-d-ois-line/dialog-cases");

after(() => {
  dialogs.cleanup();
  fixture.cleanup();
  restore();
});

caseBegin("relation-to-the-lines", "hooks/lib/qcd-kpi/d-ois-line.js");
lines.relationCases();
caseEnd();

caseBegin("value-and-its-absence", "hooks/lib/qcd-kpi/d-ois-line.js");
lines.valueCases();
caseEnd();

caseBegin("no-process-to-show", "hooks/lib/qcd-kpi/d-ois-line.js");
blocks.processCases();
caseEnd();

caseBegin("bin-qcd-kpi-d-ois-line", "hooks/lib/qcd-kpi/d-ois-line.js");
dialogs.cliCases();
caseEnd();

caseBegin("measurement-expected", "hooks/lib/cron-jobs/expected.js");
lines.expectedCases();
caseEnd();

caseBegin("qcd-kpi-block", "hooks/lib/qcd-kpi/inject.js");
blocks.blockCases();
caseEnd();

caseBegin("block-of-a-pc-not-in-charge", "hooks/lib/qcd-kpi/inject.js");
blocks.idlePcCases();
caseEnd();

caseBegin("pm-block", "hooks/lib/pm-instructions/inject.js");
blocks.pmBlockCases();
caseEnd();

caseBegin("duties-parts", "hooks/lib/pm-instructions/parts.js");
parts.partsCases();
caseEnd();

caseBegin("filing-dialogs", "bin/lib/filing-dialog.js");
dialogs.dialogCases();
caseEnd();
