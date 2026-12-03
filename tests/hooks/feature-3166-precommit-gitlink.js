"use strict";
// Tests: hooks/pre-commit.d/checks/worktree-gitlink-unstage.js, hooks/pre-commit.d/registry.js
// Tags: feature-3166, pre-commit, pre-commit-node, gitlink, worktree, index, temp-index, git-index-file, gitmodules, unstage, real-git, idempotent, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: every commit runs through a copy of hooks/ in fixture repos; a developer's real global
// core.hooksPath, an IDE's commit UI (its own GIT_INDEX_FILE) and a real session's leaked gitlink
// are not exercised.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: a pre-commit check removes from the index being committed the gitlinks of in-repo
// worktrees (.claude/worktrees/<name>, not in HEAD, not a submodule of the index's .gitmodules).
// Index selection per commit form; cases in the sibling folder, selection/verdicts in *-selection.js.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeGitlinkFixture, pinHome } = require("./feature-3166-precommit-gitlink/fixture");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "f3166-precommit-")));
const unpin = pinHome(path.join(TMP, "pins"));
after(() => {
  unpin();
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const G = makeGitlinkFixture(TMP, gitInit);
const temp = require("./feature-3166-precommit-gitlink/temp-index-cases");

caseBegin("plain-commit-real-index-unstage-and-block", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
temp.plainCommits(G);
caseEnd();

caseBegin("commit-a-and-i-lock-index-unstage-and-block", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
temp.lockIndexCommits(G);
caseEnd();

caseBegin("only-mode-next-index-unstage-and-block", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
temp.onlyModeCommits(G);
caseEnd();

caseBegin("caller-git-index-file-unstage", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
temp.callerIndex(G);
caseEnd();
