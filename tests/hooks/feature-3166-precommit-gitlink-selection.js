"use strict";
// Tests: hooks/pre-commit.d/checks/worktree-gitlink-unstage.js, hooks/pre-commit.d/registry.js
// Tags: feature-3166, pre-commit, pre-commit-node, gitlink, worktree, index, gitmodules, unstage, real-git, idempotent, dup-group-keep:time-hard-limit, scope:issue-specific, TL2, pwsh-not-required, feature-3085, early-run
// TL3 gap: every commit runs through a copy of hooks/ in fixture repos; a developer's real global
// core.hooksPath, an IDE's commit UI and a real session's leaked gitlink are not exercised.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: which gitlinks the pre-commit check selects, and what it returns. The index each commit
// form unstages from is covered by feature-3166-precommit-gitlink.js, whose folder holds the cases
// and the fixture G used here.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeGitlinkFixture, pinHome } = require("./feature-3166-precommit-gitlink/fixture");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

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

// #3085: both declarations are mandatory, so a new row cannot join the early run undecided.
caseBegin("validate-rejects-a-row-without-the-early-run-declarations", "hooks/pre-commit.d/registry.js");
const registry = require("../../hooks/pre-commit.d/registry.js");
const missingIn = (rows, field) => rows.filter((r) => typeof r[field] !== "boolean").map((r) => r.name);
const without = (rows, i, field) => rows.map((r, n) => {
  const copy = { ...r };
  if (n === i) delete copy[field];
  return copy;
});
test("validate() rejects any check without earlyRun", () => {
  const { CHECKS, AGENTS_REPO_GATES, validate } = registry;
  assert.deepStrictEqual(missingIn(CHECKS, "earlyRun"), [], "shipped checks without a boolean earlyRun");
  assert.doesNotThrow(() => validate(CHECKS, AGENTS_REPO_GATES));
  CHECKS.forEach((c, i) => assert.throws(() => validate(without(CHECKS, i, "earlyRun"), AGENTS_REPO_GATES), undefined, c.name));
});
test("validate() rejects any agents-repo gate without mainCheckoutDependent", () => {
  const { CHECKS, AGENTS_REPO_GATES, validate } = registry;
  assert.deepStrictEqual(missingIn(AGENTS_REPO_GATES, "mainCheckoutDependent"), [], "shipped gates without a boolean mainCheckoutDependent");
  AGENTS_REPO_GATES.forEach((g, i) => assert.throws(() => validate(CHECKS, without(AGENTS_REPO_GATES, i, "mainCheckoutDependent")), undefined, g.name));
});
caseEnd();
