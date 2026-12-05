"use strict";
// Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/session-scope.js, hooks/enforce-worktree/subdir-repo-probe.js
// Tags: fix-3236, enforce-worktree, spawn-count, additional-repos, real-git, TL2, scope:common
// TL3 gap: no live Claude Code session drives the hook; it runs as a child Node process whose
// child_process calls tests/lib/node-spawn-log.js records, so only git starts are counted.
//
// #3236: every Edit/Write started one git per subdirectory of a non-repo
// ENFORCE_WORKTREE_ADDITIONAL_REPOS entry. A subdirectory the file system proves is not a repo
// must cost no git process, and no verdict may become looser than git's own answer.
// Case bodies and fixtures: ./fix-3236-enforce-worktree-spawn-bound/.

const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const C = require("./fix-3236-enforce-worktree-spawn-bound/context");
after(() => {
  restore();
  C.cleanup();
});
const S = require("./fix-3236-enforce-worktree-spawn-bound/spawn-cases");
const P = require("./fix-3236-enforce-worktree-spawn-bound/probe-cases");
const K = require("./fix-3236-enforce-worktree-spawn-bound/probe-config-cases");
const U = require("./fix-3236-enforce-worktree-spawn-bound/scope-cases");
const D = require("./fix-3236-enforce-worktree-spawn-bound/discovery-env-cases");
const R = require("./fix-3236-enforce-worktree-spawn-bound/root-parity-cases");

caseBegin("spawn-count-does-not-grow-with-non-repo-subdirs", "hooks/enforce-worktree/session-scope.js");
test("spawn-count-does-not-grow-with-non-repo-subdirs", S.countDoesNotGrow);
caseEnd();

caseBegin("spawn-count-stays-under-the-explicit-bound", "hooks/enforce-worktree.js");
test("spawn-count-stays-under-the-explicit-bound", S.countUnderBound);
caseEnd();

caseBegin("probe-subdir-classifies-each-layout", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-classifies-each-layout", P.classifiesEachLayout);
caseEnd();

caseBegin("probe-subdir-agrees-with-git", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-agrees-with-git", P.agreesWithGit);
caseEnd();

caseBegin("probe-subdir-worktree-config-core-worktree-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-worktree-config-core-worktree-is-undecidable", P.worktreeConfigIsUndecidable);
caseEnd();

caseBegin("probe-subdir-symlinked-git-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-symlinked-git-is-undecidable", P.symlinkedGitIsUndecidable);
caseEnd();

caseBegin("probe-subdir-lstat-failure-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-lstat-failure-is-undecidable", P.lstatFailureIsUndecidable);
caseEnd();

caseBegin("lstat-failure-subdir-reaches-the-resolver", "hooks/enforce-worktree/session-scope.js");
test("lstat-failure-subdir-reaches-the-resolver", P.lstatFailureReachesTheResolver);
caseEnd();

caseBegin("probe-subdir-include-and-include-if-are-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-include-and-include-if-are-undecidable", K.includeIsUndecidable);
caseEnd();

caseBegin("probe-subdir-commondir-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-commondir-is-undecidable", K.commondirIsUndecidable);
caseEnd();

caseBegin("probe-subdir-config-worktree-without-extension-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-config-worktree-without-extension-is-undecidable", K.configWorktreeAloneIsUndecidable);
caseEnd();

caseBegin("probe-subdir-linked-gitdir-config-worktree-is-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-linked-gitdir-config-worktree-is-undecidable", K.linkedGitdirConfigWorktreeIsUndecidable);
caseEnd();

caseBegin("probe-subdir-core-bare-false-spellings-and-valueless-bare", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-core-bare-false-spellings-and-valueless-bare", K.bareValues);
caseEnd();

caseBegin("probe-subdir-config-read-failures-are-undecidable", "hooks/enforce-worktree/subdir-repo-probe.js");
test("probe-subdir-config-read-failures-are-undecidable", K.readFailuresAreUndecidable);
caseEnd();

caseBegin("narrowed-roots-skip-none-and-defer-to-the-resolver", "hooks/enforce-worktree/session-scope.js");
test("narrowed-roots-skip-none-and-defer-to-the-resolver", U.narrowedSkipsNone);
caseEnd();

caseBegin("discovery-env-disables-the-probe", "hooks/enforce-worktree/session-scope.js");
test("discovery-env-disables-the-probe", U.discoveryEnvDisablesProbe);
caseEnd();

caseBegin("session-roots-trust-fs-for-repo-subdirs", "hooks/enforce-worktree/session-scope.js");
test("session-roots-trust-fs-for-repo-subdirs", U.sessionRootsTrustFs);
caseEnd();

caseBegin("undecidable-subdir-root-from-the-resolver-is-added", "hooks/enforce-worktree/session-scope.js");
test("undecidable-subdir-root-from-the-resolver-is-added", U.undecidableRootFromResolver);
caseEnd();

caseBegin("discovery-env-disables-the-probe-under-trust-fs", "hooks/enforce-worktree/session-scope.js");
test("discovery-env-disables-the-probe-under-trust-fs", U.discoveryEnvDisablesProbeUnderTrustFs);
caseEnd();

caseBegin("lazy-session-roots-compute-once-on-demand", "hooks/enforce-worktree/session-scope.js");
test("lazy-session-roots-compute-once-on-demand", U.lazyRootsComputeOnce);
caseEnd();

caseBegin("discovery-env-lists-the-seven-variables", "hooks/enforce-worktree/subdir-repo-probe.js");
test("discovery-env-lists-the-seven-variables", D.discoveryEnvNames);
caseEnd();

caseBegin("each-discovery-variable-sends-every-subdir-to-the-resolver", "hooks/enforce-worktree/session-scope.js");
test("each-discovery-variable-sends-every-subdir-to-the-resolver", D.eachDiscoveryVarDisablesProbe);
caseEnd();

caseBegin("scan-root-equals-git-root-as-set-has-consumes-it", "hooks/enforce-worktree/session-scope.js");
test("scan-root-equals-git-root-as-set-has-consumes-it", R.scanRootEqualsGitRoot);
caseEnd();

caseBegin("edit-of-scanned-main-checkout-through-a-junction-is-blocked", "hooks/enforce-worktree.js");
test("edit-of-scanned-main-checkout-through-a-junction-is-blocked", R.junctionMainCheckoutBlocked);
caseEnd();

caseBegin("scanned-linked-worktree-is-in-session-scope", "hooks/enforce-worktree.js");
test("scanned-linked-worktree-is-in-session-scope", R.scannedLinkedWorktreeInScope);
caseEnd();
