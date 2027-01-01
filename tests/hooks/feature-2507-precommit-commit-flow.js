"use strict";
// Tests: hooks/pre-commit.d/registry.js, hooks/pre-commit.d/orchestrator.js, hooks/pre-commit.d/main.js, hooks/pre-commit.d/checks/enforce-worktree.js, hooks/pre-commit.d/checks/code-lang.js, hooks/pre-commit.d/checks/sh-exec-bit.js, hooks/pre-commit.d/checks/prompt-extraction.js, hooks/pre-commit.d/checks/tests-frontmatter.js, hooks/pre-commit.d/checks/agents-repo-gates.js, hooks/pre-commit.d/checks/comment-block-size.js, hooks/pre-commit.d/checks/repo-visibility.js, hooks/pre-commit.d/checks/env-file-block.js, hooks/pre-commit.d/checks/outbound-scan.js
// Tags: TL2, pre-commit, pre-commit-node, real-git, commit-wiring, section-markers, scope:issue-specific
// #2507: the main paths of a real `git commit` through a copy of hooks/ and bin/ — the marker
// sequence, every blocking section, the test-file gates, a foreign repo and a non-GitHub origin.
// Kept apart from tests/hooks/feature-2507-precommit-node.js (whose directory holds the cases and
// the commit template) so each file stays inside the per-file time budget.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeTemplate } = require("./feature-2507-precommit-node/commit-template");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2507-precommit-flow-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const X = makeTemplate(TMP, gitInit);
const flow = require("./feature-2507-precommit-node/commit-flow-cases");

caseBegin("commit-clean-marker-sequence", "hooks/pre-commit.d/registry.js");
flow.cleanSequence(X);
caseEnd();

caseBegin("commit-blocking-section-wording-and-stop-point", "hooks/pre-commit.d/orchestrator.js");
flow.blockingSections(X);
caseEnd();

caseBegin("commit-test-file-gates-case-marker-and-language-match", "hooks/pre-commit.d/orchestrator.js");
flow.testFileGates(X);
caseEnd();

caseBegin("commit-foreign-repo-global-hooks-path", "hooks/pre-commit.d/main.js");
flow.foreignRepo(X);
caseEnd();

caseBegin("commit-non-github-origin-ends-at-repo-visibility", "hooks/pre-commit.d/main.js");
flow.nonGithubOrigin(X);
caseEnd();
