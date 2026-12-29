"use strict";
// Tests: hooks/lib/merge-incoming.js, hooks/lib/merge-incoming/own-commits.js, hooks/lib/merge-state.js
// Tags: TL2, review-tests, review-scope, merge-incoming, reflog, octopus, merge-base, fail-closed, commit-gate, reopen, real-git, security, scope:issue-specific, issue-3325
// #3325: when the origin of a path cannot be told (no usable reflog, no origin ref, a broken MERGE_HEAD, several
// merge bases, a failed git call), nothing is excluded; an octopus or side-branch merge in progress is no such failure.
// It also runs the cases where the reflog can tell: a pushed own commit that was replayed or merged is not excluded.
// Cases live in ./feature-3193-merge-incoming-freshness/ (nothing-excluded, own-commits, git-failure).
// TL3 gap: a git call that really times out; here its result is replaced by the one spawnSync returns then.
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const h = require("./feature-3193-merge-incoming-freshness/setup")({ test });
const N = require("./feature-3193-merge-incoming-freshness/nothing-excluded")(h);
const O = require("./feature-3193-merge-incoming-freshness/own-commits")(h);
const G =require("./feature-3193-merge-incoming-freshness/git-failure")(h);

caseBegin("no-reflog-excludes-nothing", "hooks/lib/merge-incoming/own-commits.js");
N.noReflog();
caseEnd();

caseBegin("reflog-gap-excludes-nothing", "hooks/lib/merge-incoming/own-commits.js");
N.reflogGap();
caseEnd();

caseBegin("reflog-without-recorded-head-excludes-nothing", "hooks/lib/merge-incoming/own-commits.js");
N.reflogWithoutRecordedHead();
caseEnd();

caseBegin("reflog-not-up-to-date-excludes-nothing", "hooks/lib/merge-incoming/own-commits.js");
N.reflogNotUpToDate();
caseEnd();

caseBegin("local-default-ref-excludes-nothing", "hooks/lib/merge-incoming.js");
N.localDefaultRef();
caseEnd();

caseBegin("broken-merge-head-excludes-nothing", "hooks/lib/merge-state.js");
N.brokenMergeHead();
caseEnd();

caseBegin("octopus-in-progress-keeps-the-exclusion", "hooks/lib/merge-incoming.js");
N.octopusInProgress();
caseEnd();

caseBegin("side-merge-after-a-fast-forward-keeps-the-exclusion", "hooks/lib/merge-incoming.js");
N.sideMergeAfterFastForward();
caseEnd();

caseBegin("several-merge-bases-exclude-nothing", "hooks/lib/merge-incoming.js");
N.severalMergeBases();
caseEnd();

caseBegin("no-recorded-head-excludes-nothing", "hooks/lib/merge-incoming.js");
N.noRecordedHead();
caseEnd();

caseBegin("own-commit-replayed-by-a-rebase", "hooks/lib/merge-incoming/own-commits.js");
O.rebasedOwnCommit();
caseEnd();

caseBegin("pushed-commit-after-return-to-recorded-head", "hooks/lib/merge-incoming/own-commits.js");
O.returnToRecordedHead();
caseEnd();

caseBegin("commit-pushed-before-the-record-is-incoming", "hooks/lib/merge-incoming/own-commits.js");
O.pushedBeforeTheRecord();
caseEnd();

caseBegin("default-branch-commit-merged-in-the-same-worktree", "hooks/lib/merge-incoming/own-commits.js");
O.mergedInTheSameWorktree();
caseEnd();

caseBegin("any-failed-git-call-excludes-nothing", "hooks/lib/merge-state.js");
G.everyGitCall();
caseEnd();

caseBegin("failed-listing-of-an-unknown-operation-excludes-nothing", "hooks/lib/merge-incoming/own-commits.js");
G.unknownOperationRange();
caseEnd();
