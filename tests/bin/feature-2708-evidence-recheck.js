"use strict";
// Tests: bin/sweep-issues/exclusions.js, bin/sweep-issues/verify-evidence.js, bin/sweep-issues/run-evidence-test.sh, bin/sweep-issues/recheck.js, bin/sweep-issues/gh-json.js, bin/sweep-issues/evidence-lookup.js
// Tags: TL2, bin, sweep-issues, evidence, recheck, table-driven, test-lang-exception:e2e, scope:issue-specific
// #2708: the evidence of a candidate, its exclusions, its test run and its recheck before a write.
// The cases live in feature-2708-evidence-recheck/; this file is the dispatcher.
// TL3 gap (what this test does NOT catch):
// - the answers of the real gh, GitHub GraphQL and wip-state.sh; io.run and io.graphql are stubbed.
// - a real board lookup, a real sub-issue query and the real outbound scan of a posted comment.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

for (const v of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) delete process.env[v];
const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2708er-")));
Object.assign(process.env, { GIT_CEILING_DIRECTORIES: TMP, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file" });
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const F = require("./feature-2708-evidence-recheck/fixtures").makeFixtures(TMP, gitInit);
const X = require("./feature-2708-evidence-recheck/exclusions-cases");
const V = require("./feature-2708-evidence-recheck/verify-evidence-cases");
const R = require("./feature-2708-evidence-recheck/recheck-cases");
const S = require("./feature-2708-evidence-recheck/run-evidence-test-cases");
const N = require("./feature-2708-evidence-recheck/no-body-command-cases");

caseBegin("the stubs record a write", "bin/sweep-issues/recheck.js");
R.stubChecks(F);
caseEnd();

caseBegin("loadExclusions fails closed on an unread list", "bin/sweep-issues/exclusions.js");
X.loadExclusionsChecks(F);
caseEnd();

caseBegin("exclusionOf names the worktree, the open PR or the recent start", "bin/sweep-issues/exclusions.js");
X.exclusionOfChecks(F);
caseEnd();

caseBegin("checkWip excludes work in progress and a failed check", "bin/sweep-issues/exclusions.js");
X.checkWipChecks(F);
caseEnd();

caseBegin("verifyResult passes each category with its evidence", "bin/sweep-issues/verify-evidence.js");
V.passingChecks(F);
caseEnd();

caseBegin("verifyResult failed reasons", "bin/sweep-issues/verify-evidence.js");
V.failedReasonChecks(F);
caseEnd();

caseBegin("a merged PR is found on main after a history rewrite", "bin/sweep-issues/evidence-lookup.js");
V.rewrittenHistoryChecks(F);
caseEnd();

caseBegin("verifyResult checks what a valid verdict cites", "bin/sweep-issues/verify-evidence.js");
V.validVerdictChecks(F);
caseEnd();

caseBegin("verifyResult required evidence per category", "bin/sweep-issues/verify-evidence.js");
V.requiredEvidenceChecks(F);
caseEnd();

caseBegin("verifyResult category and operation pairs", "bin/sweep-issues/verify-evidence.js");
V.operationChecks(F);
caseEnd();

caseBegin("verifyResult display-only reasons", "bin/sweep-issues/verify-evidence.js");
V.displayOnlyChecks(F);
caseEnd();

caseBegin("verifyResult off the current main per category", "bin/sweep-issues/verify-evidence.js");
V.offMainChecks(F);
caseEnd();

caseBegin("verifyResult scope-reduce needs new evidence", "bin/sweep-issues/verify-evidence.js");
V.newEvidenceChecks(F);
caseEnd();

caseBegin("verifyResult lowers an incomplete deep result", "bin/sweep-issues/verify-evidence.js");
V.levelChecks(F);
caseEnd();

caseBegin("verifyResult runs no command of the issue", "bin/sweep-issues/verify-evidence.js");
N.verifyChecks(F);
caseEnd();

caseBegin("recheckCandidate passes an unchanged candidate", "bin/sweep-issues/recheck.js");
R.passingChecks(F);
caseEnd();

caseBegin("recheckCandidate runs the test in the execute phase only", "bin/sweep-issues/recheck.js");
R.testRunChecks(F);
caseEnd();

caseBegin("recheckCandidate off the current main", "bin/sweep-issues/recheck.js");
R.offMainChecks(F);
caseEnd();

caseBegin("recheckCandidate stale conditions", "bin/sweep-issues/recheck.js");
R.staleChecks(F);
caseEnd();

caseBegin("recheckCandidate display-only conditions", "bin/sweep-issues/recheck.js");
R.displayOnlyChecks(F);
caseEnd();

caseBegin("recheckCandidate parent row", "bin/sweep-issues/recheck.js");
R.parentChecks(F);
caseEnd();

caseBegin("recheckCandidate runs no command of the issue", "bin/sweep-issues/recheck.js");
N.recheckChecks(F, R.recheck);
caseEnd();

caseBegin("run-evidence-test.sh result line and exit", "bin/sweep-issues/run-evidence-test.sh");
S.resultChecks(F);
caseEnd();

caseBegin("run-evidence-test.sh refusals", "bin/sweep-issues/run-evidence-test.sh");
S.refusalChecks(F);
caseEnd();

caseBegin("run-evidence-test.sh dry run and usage errors", "bin/sweep-issues/run-evidence-test.sh");
S.optionChecks(F);
caseEnd();
