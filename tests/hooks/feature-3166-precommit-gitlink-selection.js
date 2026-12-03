"use strict";
// Tests: hooks/pre-commit.d/checks/worktree-gitlink-unstage.js, hooks/pre-commit.d/registry.js
// Tags: feature-3166, pre-commit, pre-commit-node, gitlink, worktree, index, gitmodules, unstage, real-git, idempotent, dup-group-keep:time-hard-limit, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: every commit runs through a copy of hooks/ in fixture repos; a developer's real global
// core.hooksPath, an IDE's commit UI and a real session's leaked gitlink are not exercised.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: which gitlinks the pre-commit check selects, and what it returns. The index each commit
// form unstages from is covered by feature-3166-precommit-gitlink.js, whose folder holds the cases
// and the fixture G used here.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeGitlinkFixture, pinHome } = require("./feature-3166-precommit-gitlink/fixture");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "f3166-selection-")));
const unpin = pinHome(path.join(TMP, "pins"));
after(() => {
  unpin();
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const G = makeGitlinkFixture(TMP, gitInit);
const sel = require("./feature-3166-precommit-gitlink/selection-cases");
const unit = require("./feature-3166-precommit-gitlink/unit-cases");

caseBegin("gitlinks-outside-the-base-or-in-head-are-committed", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
sel.notTargeted(G);
caseEnd();

caseBegin("gitmodules-submodules-are-committed", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
sel.submodules(G);
caseEnd();

caseBegin("unreadable-or-unstaged-gitmodules", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
sel.unreadable(G);
caseEnd();

caseBegin("ordinary-commit-starts-no-git", "hooks/pre-commit.d/registry.js");
unit.ordinaryCommit(G);
caseEnd();

caseBegin("check-verdicts-and-idempotency", "hooks/pre-commit.d/checks/worktree-gitlink-unstage.js");
unit.verdicts(G);
caseEnd();
