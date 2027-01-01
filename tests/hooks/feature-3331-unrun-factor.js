#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/part-merge.js, hooks/workflow-run-tests/open-factors.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, late-dispatch, scope:issue-specific, issue-3331
// #3331: tests a split selection has not run yet hold run_tests open until a run deals with them.
// TL3 gap (what this test does NOT catch):
// - A live /run-tests session whose real run-all.sh and worker write these results.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { test } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f3331-unrun");
process.env.DEFAULT_BRANCHES = "main,master";
const D = require("./feature-2688-run-parts/drive");
const R = require("./feature-2688-run-parts/route");
const U = require("./feature-3331-unrun-factor/kit");
const { RESET_EXIT, needsFullRun, factorLines } = require("../../hooks/workflow-run-tests/open-factors");

const WRITE = require("./feature-3331-unrun-factor/writing")({ test, U, D, R });
const CLOSE = require("./feature-3331-unrun-factor/closing")({ test, U, D, R });
const CAP = require("./feature-3331-unrun-factor/cap")({ test, U, D, R });

caseBegin("unrun-record-form", "hooks/workflow-run-tests/part-merge.js");
WRITE.form();
caseEnd();

caseBegin("unrun-record-replace-and-add", "hooks/workflow-run-tests/record-run.js");
WRITE.modes();
caseEnd();

caseBegin("unrun-record-reopens-a-complete-step", "hooks/workflow-run-tests/record-run.js");
WRITE.reopen();
caseEnd();

caseBegin("unrun-record-keeps-a-pending-verdict", "hooks/workflow-run-tests/record-run.js");
WRITE.pending();
caseEnd();

caseBegin("unrun-record-keeps-a-failure-without-parts", "hooks/workflow-run-tests/record-run.js");
WRITE.withoutParts();
caseEnd();

caseBegin("unrun-test-closed-by-a-proven-run", "hooks/workflow-run-tests/run-parts.js");
CLOSE.rows();
caseEnd();

caseBegin("unrun-first-green-part-completes-nothing", "hooks/workflow-run-tests/run-parts.js");
CLOSE.parts();
caseEnd();

caseBegin("unrun-test-closed-by-its-absence", "hooks/workflow-run-tests/run-parts.js");
CLOSE.absent();
caseEnd();

caseBegin("unrun-test-closes-on-a-skip-a-failure-does-not", "hooks/workflow-run-tests/run-parts.js");
CLOSE.skip();
caseEnd();

caseBegin("unrun-test-not-closed-by-a-late-run", "hooks/workflow-run-tests/run-parts.js");
CLOSE.late();
caseEnd();

caseBegin("unrun-element-outside-the-window-cap", "hooks/workflow-run-tests/part-merge.js");
CAP.groups();
caseEnd();

caseBegin("unrun-factor-offers-its-own-exit", "hooks/workflow-run-tests/open-factors.js");
test("the line of an unrun factor names its test and offers neither the reset nor an accept", () => {
  const f = { kind: "unrun", seq: 2, path: D.A };
  const [line] = factorLines([f]);
  assert.strictEqual(needsFullRun(f), false);
  assert.ok(line.includes(D.A), line);
  assert.ok(line.includes("timeout_seconds"), line);
  for (const wrong of [RESET_EXIT, "UNRUNNABLE", "truncated"]) assert.ok(!line.includes(wrong), `${wrong}: ${line}`);
});
caseEnd();
