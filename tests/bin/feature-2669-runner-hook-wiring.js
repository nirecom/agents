#!/usr/bin/env node
"use strict";
// Tests: bin/worker-dispatch/workers/test-runner.js, hooks/workflow-run-tests.js, hooks/workflow-run-tests/dispatch-outcome.js, bin/run-tests-baseline, bin/lib/run-all-hits.sh, bin/lib/run-all-worktree-change-detect.sh
// Tags: TL2, bin, hooks, worker-dispatch, run-tests, baseline, hit-attribution, root-decoy, worktree-change-detection, integration, missing-test-file, scope:issue-specific
// #2669 end to end: the real dispatcher runs the real tests/run-all.sh over fixture tests that
// reach the command guard; the real run_tests hook reads what it left (file and stdout routes),
// and the real baseline CLI stops at the hit that run recorded. T8: the worker module's log
// tail and hits list. Parts live in feature-2669-runner-hook-wiring/; T10 (every route records the
// same hits) runs from tests/hooks/feature-2688-run-parts.js.

// TL3 gap (what this test does NOT catch):
// - Claude Code itself delivering the PostToolUse call; the test wraps the dispatcher's real stdout in the hook's input JSON.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const { totals } = require("./feature-2669-runner-hook-wiring/common");
const realRun = require("./feature-2669-runner-hook-wiring/real-run");
const hitThenClean = require("./feature-2669-runner-hook-wiring/hit-then-clean");
const hitKinds = require("./feature-2669-runner-hook-wiring/hit-kinds");
const workerTail = require("./feature-2669-runner-hook-wiring/worker-tail");

const fails = () => totals.failed;
after(() => process.stdout.write(`Total: ${totals.passed} passed, ${totals.failed} failed\n`));

// Each group's prepare / init runs inside the group's first case, so it keeps its place between
// the groups (worker-tail's init stubs a module the earlier groups load for real).
caseBegin("real-run-with-hits-reaches-the-hook", "hooks/workflow-run-tests.js");
test("real-run-with-hits-reaches-the-hook", () => noNewFailures(fails, () => {
  realRun.prepare();
  realRun.withHits();
}));
caseEnd();

caseBegin("real-run-without-hits-stays-green", "hooks/workflow-run-tests.js");
test("real-run-without-hits-stays-green", () => noNewFailures(fails, realRun.withoutHits));
caseEnd();

caseBegin("real-run-stdout-unknown-selection-stays-open", "hooks/workflow-run-tests.js");
test("real-run-stdout-unknown-selection-stays-open", () => noNewFailures(fails, realRun.stdoutUnknownSelectionStaysOpen));
caseEnd();

caseBegin("only-a-full-clean-run-clears-a-hit-without-a-test-id", "hooks/workflow-run-tests/dispatch-outcome.js");
test("only-a-full-clean-run-clears-a-hit-without-a-test-id", () => noNewFailures(fails, hitThenClean.hitThenCleanInOneSession));
caseEnd();

caseBegin("baseline-cli-stops-at-the-real-runs-hit", "bin/run-tests-baseline");
test("baseline-cli-stops-at-the-real-runs-hit", () => noNewFailures(fails, realRun.baselineOnRealRun));
caseEnd();

caseBegin("worktree-change-hit-reaches-the-hook-and-baseline-cli", "bin/lib/run-all-worktree-change-detect.sh");
test("worktree-change-hit-reaches-the-hook-and-baseline-cli", () => noNewFailures(fails, () => {
  hitKinds.prepare();
  hitKinds.worktreeChangeHit();
}));
caseEnd();

caseBegin("root-decoy-hit-reaches-the-hook-and-baseline-cli", "bin/lib/run-all-hits.sh");
test("root-decoy-hit-reaches-the-hook-and-baseline-cli", () => noNewFailures(fails, hitKinds.rootDecoyHit));
caseEnd();

caseBegin("log-tail-keeps-priority-lines", "bin/worker-dispatch/workers/test-runner.js");
test("log-tail-keeps-priority-lines", () => noNewFailures(fails, () => {
  workerTail.init();
  workerTail.logTailKeepsPriorityLines();
}));
caseEnd();

caseBegin("worker-collects-hits", "bin/worker-dispatch/workers/test-runner.js");
test("worker-collects-hits", () => noNewFailures(fails, workerTail.workerCollectsHits));
caseEnd();

caseBegin("worker-emits-missing-file-token", "bin/worker-dispatch/workers/test-runner.js");
test("worker-emits-missing-file-token", () => noNewFailures(fails, workerTail.workerEmitsMissingFileToken));
caseEnd();
