"use strict";
// Tests: hooks/lib/merge-incoming.js, hooks/lib/merge-incoming/own-commits.js, hooks/workflow-gate/review-tests-evidence.js
// Tags: TL2, review-tests, review-scope, merge-incoming, reflog, rebase, fast-forward, commit-gate, reopen, real-git, security, scope:issue-specific, issue-3325
// #3325: after a fast-forward or a rebase onto origin/main only the paths main changed leave the review scope; a
// path this branch changed, staged or committed, stays in it. The user's rename settings do not change the answer.
// A commit made in this worktree and already pushed to origin/main is told from an incoming one by the HEAD reflog,
// whatever git operation made it; the replayed and merged ones run in the -nothing-excluded.js sibling, to share the time.
// Cases live in ./feature-3193-merge-incoming-freshness/ (moved-main, own-commits).
// TL3 gap: a real rebase of a live session's worktree followed by /review-tests; the reflog messages of a git
// version other than the installed one.
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const h = require("./feature-3193-merge-incoming-freshness/setup")({ test });
const M = require("./feature-3193-merge-incoming-freshness/moved-main")(h);
const O = require("./feature-3193-merge-incoming-freshness/own-commits")(h);

caseBegin("fast-forward-drops-only-incoming", "hooks/workflow-gate/review-tests-evidence.js");
M.fastForwardDropsOnlyIncoming();
caseEnd();

caseBegin("rebase-with-ancestor-head", "hooks/workflow-gate/review-tests-evidence.js");
M.rebaseWithAncestorHead();
caseEnd();

caseBegin("older-main-version-is-not-incoming", "hooks/lib/merge-incoming.js");
M.olderMainVersion();
caseEnd();

caseBegin("staged-main-version-on-an-older-head-stays-in-scope", "hooks/lib/merge-incoming.js");
M.stagedMainVersionOnOlderHead();
caseEnd();

caseBegin("test-put-back-to-main-stays-in-scope", "hooks/lib/merge-incoming/own-commits.js");
M.putBackToMain();
caseEnd();

caseBegin("main-renamed-test-is-incoming", "hooks/lib/merge-incoming.js");
M.mainRenamed();
caseEnd();

caseBegin("branch-renamed-incoming-test-stays-in-scope", "hooks/lib/merge-incoming.js");
M.branchRenamed();
caseEnd();

caseBegin("own-commit-on-default-branch", "hooks/lib/merge-incoming/own-commits.js");
O.defaultBranch();
caseEnd();

caseBegin("commits-of-an-unclassified-operation", "hooks/lib/merge-incoming/own-commits.js");
O.unclassifiedOperation();
caseEnd();

caseBegin("operations-that-make-one-commit", "hooks/lib/merge-incoming/own-commits.js");
O.commitMakingOperations();
caseEnd();
