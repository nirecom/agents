"use strict";
// Tests: bin/sweep-issues/pipeline.js, bin/sweep-issues/pipeline/actions.js, bin/sweep-issues/pipeline/approval.js, bin/sweep-issues/pipeline/begin.js, bin/sweep-issues/pipeline/context.js, bin/sweep-issues/pipeline/execution.js, bin/sweep-issues/pipeline/ingest.js, bin/sweep-issues/pipeline/results.js, bin/sweep-issues/pipeline/survey.js, bin/sweep-issues/pipeline/tier1.js, bin/sweep-issues/issue-snapshot.js, bin/sweep-issues/prefilter.js, bin/sweep-issues/approval-view.js
// Tags: TL2, sweep-issues, semantic-sweep, approval, dry-run, scope:issue-specific, pwsh-not-required
// #2708: one semantic sweep from begin to the answers of the user and the record of the run that follows,
// driven through the real pipeline.js with `gh` and `git ls-remote` replaced by stubs first on PATH, plus
// the modules it reads issues with. Dispatcher only: the cases live in feature-2708-survey-flow/.
// TL3 gap: a subagent that writes the result file, AskUserQuestion, and SKILL.md following ACTION= are
// not run here; nor is GitHub itself, so a change of its answer format shows only in a real sweep.

const { after, test } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = process.env.WORKFLOW_STATE_DIR;
const F = require("./feature-2708-survey-flow/fixture");
const survey = require("./feature-2708-survey-flow/survey-cases");
const late = require("./feature-2708-survey-flow/late-and-mode-cases");
const approval = require("./feature-2708-survey-flow/approval-cases");
const execution = require("./feature-2708-survey-flow/execution-cases");
const snapshot = require("./feature-2708-survey-flow/snapshot-cases");
const clues = require("./feature-2708-survey-flow/clue-and-view-cases");

after(async () => {
  await F.settled();
  restore();
  F.cleanup();
});

caseBegin("control-stubs-come-before-the-real-gh-and-git", "bin/sweep-issues/pipeline.js");
test("control-stubs-come-before-the-real-gh-and-git", approval.stubsComeFirst);
caseEnd();

caseBegin("control-fake-gh-records-writes", "bin/sweep-issues/pipeline.js");
test("control-fake-gh-records-writes", approval.writesAreRecorded);
caseEnd();

caseBegin("snapshot-lists-over-1000-issues-without-prs", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-lists-over-1000-issues-without-prs", snapshot.listsEveryOpenIssue);
caseEnd();

caseBegin("snapshot-list-failure-is-not-a-short-list", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-list-failure-is-not-a-short-list", snapshot.listFailureIsNotAShortList);
caseEnd();

caseBegin("snapshot-issue-carries-every-comment", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-issue-carries-every-comment", snapshot.readsAllComments);
caseEnd();

caseBegin("snapshot-issue-failure-is-reported", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-issue-failure-is-reported", snapshot.issueFailureIsReported);
caseEnd();

caseBegin("snapshot-fingerprint", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-fingerprint", snapshot.fingerprints);
caseEnd();

caseBegin("snapshot-user-block-in-body-or-comment", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-user-block-in-body-or-comment", snapshot.userBlocks);
caseEnd();

caseBegin("snapshot-children-state", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-children-state", snapshot.children);
caseEnd();

caseBegin("snapshot-parent-and-whether-to-update-it", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-parent-and-whether-to-update-it", snapshot.parents);
caseEnd();

caseBegin("snapshot-file-feeds-list-band", "bin/sweep-issues/issue-snapshot.js");
test("snapshot-file-feeds-list-band", snapshot.snapshotFile);
caseEnd();

caseBegin("prefilter-clues", "bin/sweep-issues/prefilter.js");
test("prefilter-clues", clues.clues);
caseEnd();

caseBegin("prefilter-lost-clue-is-reported", "bin/sweep-issues/prefilter.js");
test("prefilter-lost-clue-is-reported", clues.lostClueIsReported);
caseEnd();

caseBegin("view-question-order", "bin/sweep-issues/approval-view.js");
test("view-question-order", clues.questionOrder);
caseEnd();

caseBegin("view-scope-reduce-comment", "bin/sweep-issues/approval-view.js");
test("view-scope-reduce-comment", clues.scopeComment);
caseEnd();

caseBegin("view-tells-every-write-of-an-operation", "bin/sweep-issues/approval-view.js");
test("view-tells-every-write-of-an-operation", clues.tellsEveryWrite);
caseEnd();

caseBegin("begin-dispatches-what-is-not-excluded", "bin/sweep-issues/pipeline/begin.js");
test("begin-dispatches-what-is-not-excluded", survey.beginDispatches);
caseEnd();

caseBegin("begin-at-most-20-issues-per-subagent", "bin/sweep-issues/pipeline/survey.js");
test("begin-at-most-20-issues-per-subagent", survey.atMostTwentyPerSubagent);
caseEnd();

caseBegin("begin-avoids-the-numbers-of-files-in-use", "bin/sweep-issues/pipeline/survey.js");
test("begin-avoids-the-numbers-of-files-in-use", survey.avoidsFilesInUse);
caseEnd();

caseBegin("begin-leaves-out-work-in-progress", "bin/sweep-issues/pipeline/survey.js");
test("begin-leaves-out-work-in-progress", survey.leavesOutWorkInProgress);
caseEnd();

caseBegin("ingest-takes-the-results-of-every-batch", "bin/sweep-issues/pipeline/results.js");
test("ingest-takes-the-results-of-every-batch", survey.ingestsEveryBatch);
caseEnd();

caseBegin("ingest-only-a-valid-deep-advances-an-issue", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-only-a-valid-deep-advances-an-issue", survey.onlyDeepAdvances);
caseEnd();

caseBegin("begin-takes-carried-over-issues-first", "bin/sweep-issues/pipeline/survey.js");
test("begin-takes-carried-over-issues-first", survey.nextSurveyStartsWithCarried);
caseEnd();

caseBegin("round-takes-each-target-once", "bin/sweep-issues/pipeline/survey.js");
test("round-takes-each-target-once", survey.roundTakesEachTargetOnce);
caseEnd();

caseBegin("ingest-counts-and-report-lines", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-counts-and-report-lines", survey.countsAndReport);
caseEnd();

caseBegin("ingest-saves-only-verified-candidates", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-saves-only-verified-candidates", survey.savesOnlyVerified);
caseEnd();

caseBegin("ingest-issue-changed-during-the-survey", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-issue-changed-during-the-survey", survey.changedDuringSurvey);
caseEnd();

caseBegin("ingest-missing-or-broken-result-file", "bin/sweep-issues/pipeline/results.js");
test("ingest-missing-or-broken-result-file", survey.unreadableResults);
caseEnd();

caseBegin("ingest-refuses-malformed-and-copied-text", "bin/sweep-issues/pipeline/results.js");
test("ingest-refuses-malformed-and-copied-text", survey.unusableResults);
caseEnd();

caseBegin("ingest-result-after-the-survey-closed", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-result-after-the-survey-closed", late.resultAfterClose);
caseEnd();

caseBegin("ingest-survey-of-another-session-or-expired", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-survey-of-another-session-or-expired", late.strayedSurveyIsRefused);
caseEnd();

caseBegin("ingest-after-the-checkout-moved-drops-nothing", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-after-the-checkout-moved-drops-nothing", survey.movedCheckoutDropsNothing);
caseEnd();

caseBegin("tier-1-approved-and-executed-during-a-survey", "bin/sweep-issues/pipeline/execution.js");
test("tier-1-approved-and-executed-during-a-survey", late.overtakenSetup);
caseEnd();

caseBegin("ingest-result-older-than-an-approval-or-execution", "bin/sweep-issues/pipeline/ingest.js");
test("ingest-result-older-than-an-approval-or-execution", late.overtakenResultIgnored);
caseEnd();

caseBegin("dry-run-changes-not-one-byte", "bin/sweep-issues/pipeline/begin.js");
test("dry-run-changes-not-one-byte", late.dryRunWritesNothing);
caseEnd();

caseBegin("survey-only-asks-nothing", "bin/sweep-issues/pipeline/ingest.js");
test("survey-only-asks-nothing", late.surveyOnlyAsksNothing);
caseEnd();

caseBegin("no-session-incomplete-list-light-save-tier-1-only", "bin/sweep-issues/pipeline/tier1.js");
test("no-session-incomplete-list-light-save-tier-1-only", late.tierOneOnlyRuns);
caseEnd();

caseBegin("broken-store-stops-until-repair", "bin/sweep-issues/pipeline/context.js");
test("broken-store-stops-until-repair", late.brokenStoreStops);
caseEnd();

caseBegin("present-shows-what-is-approved", "bin/sweep-issues/pipeline/approval.js");
test("present-shows-what-is-approved", approval.screenShowsWhatIsApproved);
caseEnd();

caseBegin("decide-all-then-execute", "bin/sweep-issues/pipeline/approval.js");
test("decide-all-then-execute", approval.approveAll);
caseEnd();

caseBegin("decide-some-declines-the-rest", "bin/sweep-issues/pipeline/approval.js");
test("decide-some-declines-the-rest", approval.approveSome);
caseEnd();

caseBegin("decide-decline-everything", "bin/sweep-issues/pipeline/approval.js");
test("decide-decline-everything", approval.declineAll);
caseEnd();

caseBegin("decide-rejects-bad-numbers", "bin/sweep-issues/pipeline/approval.js");
test("decide-rejects-bad-numbers", approval.rejectsBadNumbers);
caseEnd();

caseBegin("decide-rejects-another-token", "bin/sweep-issues/pipeline/approval.js");
test("decide-rejects-another-token", approval.rejectsOtherTokens);
caseEnd();

caseBegin("decide-asks-again-for-a-changed-candidate", "bin/sweep-issues/pipeline/approval.js");
test("decide-asks-again-for-a-changed-candidate", approval.asksAgainAfterChange);
caseEnd();

caseBegin("decide-does-not-run-an-expired-approval", "bin/sweep-issues/pipeline/approval.js");
test("decide-does-not-run-an-expired-approval", approval.expiredApprovalIsNotExecuted);
caseEnd();

caseBegin("present-drops-outdated-candidates", "bin/sweep-issues/pipeline/approval.js");
test("present-drops-outdated-candidates", approval.presentDropsOutdated);
caseEnd();

caseBegin("present-resumes-an-approved-run", "bin/sweep-issues/pipeline/approval.js");
test("present-resumes-an-approved-run", approval.presentResumes);
caseEnd();

caseBegin("present-leaves-the-approval-of-another-session", "bin/sweep-issues/pipeline/approval.js");
test("present-leaves-the-approval-of-another-session", approval.leavesOtherApprovals);
caseEnd();

caseBegin("light-begin-resumes-an-approved-run", "bin/sweep-issues/pipeline/approval.js");
test("light-begin-resumes-an-approved-run", approval.lightBeginResumes);
caseEnd();

caseBegin("not-current-main-holds-back-checkout-evidence", "bin/sweep-issues/pipeline/approval.js");
test("not-current-main-holds-back-checkout-evidence", approval.notCurrentMain);
caseEnd();

caseBegin("display-only-candidate-cannot-be-approved", "bin/sweep-issues/pipeline/approval.js");
test("display-only-candidate-cannot-be-approved", approval.displayOnlyIsNotApprovable);
caseEnd();

caseBegin("approved-lists-the-order-of-the-run", "bin/sweep-issues/pipeline/execution.js");
test("approved-lists-the-order-of-the-run", execution.runOrder);
caseEnd();

caseBegin("claim-hands-over-what-was-approved", "bin/sweep-issues/pipeline/execution.js");
test("claim-hands-over-what-was-approved", execution.claimHandsOver);
caseEnd();

caseBegin("step-and-settle-refuse-an-older-revision", "bin/sweep-issues/pipeline/execution.js");
test("step-and-settle-refuse-an-older-revision", execution.olderRevisionIsRefused);
caseEnd();

caseBegin("claim-refuses-what-may-not-run", "bin/sweep-issues/pipeline/execution.js");
test("claim-refuses-what-may-not-run", execution.claimRefuses);
caseEnd();

caseBegin("expired-approval-stays-in-a-dry-run-and-ends-in-a-claim", "bin/sweep-issues/pipeline/execution.js");
test("expired-approval-stays-in-a-dry-run-and-ends-in-a-claim", execution.expiredApprovalIsNotClaimed);
caseEnd();

caseBegin("settle-tells-untouched-from-half-done", "bin/sweep-issues/pipeline/execution.js");
test("settle-tells-untouched-from-half-done", execution.settleRecordsTheEnd);
caseEnd();

caseBegin("resolve-and-reverify-free-an-issue", "bin/sweep-issues/pipeline/execution.js");
test("resolve-and-reverify-free-an-issue", execution.waysOutOfARun);
caseEnd();

caseBegin("every-run-prints-one-action-and-keeps-the-paths", "bin/sweep-issues/pipeline/actions.js");
test("every-run-prints-one-action-and-keeps-the-paths", approval.everyRunKeepsTheRules);
caseEnd();

caseBegin("no-run-writes-to-github", "bin/sweep-issues/pipeline.js");
test("no-run-writes-to-github", approval.noRunWritesToGitHub);
caseEnd();
