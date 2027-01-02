"use strict";
// Tests: hooks/pre-commit.d/checks/enforce-worktree.js, hooks/pre-commit.d/checks/settings-effort-unstage.js, hooks/pre-commit.d/checks/code-lang.js, hooks/pre-commit.d/checks/sh-exec-bit.js, hooks/pre-commit.d/checks/env-file-block.js, hooks/pre-commit.d/checks/comment-block-size.js, hooks/pre-commit.d/checks/prompt-extraction.js
// Tags: TL1, pre-commit, pre-commit-node, merge, real-git, scope:issue-specific, fail-closed
// #2507: the ported checks against the verdict and wording of the bash hook, and their narrowing to
// the user's own files during a merge. The agents-repo gates are in -snapshot-and-gates.js.
// Split from feature-2507-precommit-node.js by run time; the cases live in that file's directory.
// TL3 gap: the enforce-worktree TTY exemption reads from /dev/tty and needs a real terminal; only
// the isTTY flag reaches it here, so a human `git commit` run is the one end-to-end check.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeFixtures } = require("./feature-2507-precommit-node/fixtures");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2507-precommit-checks-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const F = makeFixtures(TMP, gitInit);
const ew = require("./feature-2507-precommit-node/enforce-worktree-cases");
const basic = require("./feature-2507-precommit-node/basic-checks-cases");
const cp = require("./feature-2507-precommit-node/comment-prompt-cases");
const mn = require("./feature-2507-precommit-node/merge-narrow-cases");

caseBegin("check-enforce-worktree-bash-parity", "hooks/pre-commit.d/checks/enforce-worktree.js");
ew.enforceWorktree(F);
caseEnd();

caseBegin("check-settings-effort-unstage-bash-parity", "hooks/pre-commit.d/checks/settings-effort-unstage.js");
basic.settingsEffortUnstage(F);
caseEnd();

caseBegin("check-code-lang-bash-parity", "hooks/pre-commit.d/checks/code-lang.js");
basic.codeLang(F);
caseEnd();

caseBegin("check-sh-exec-bit-bash-parity", "hooks/pre-commit.d/checks/sh-exec-bit.js");
basic.shExecBit(F);
caseEnd();

caseBegin("check-env-file-block-bash-parity", "hooks/pre-commit.d/checks/env-file-block.js");
basic.envFileBlock(F);
caseEnd();

caseBegin("check-comment-block-size", "hooks/pre-commit.d/checks/comment-block-size.js");
cp.commentBlockSize(F);
caseEnd();

caseBegin("check-prompt-extraction", "hooks/pre-commit.d/checks/prompt-extraction.js");
cp.promptExtraction(F);
caseEnd();

caseBegin("merge-narrow-code-lang", "hooks/pre-commit.d/checks/code-lang.js");
mn.mergeNarrowCases(F, "code-lang");
caseEnd();

caseBegin("merge-narrow-sh-exec-bit", "hooks/pre-commit.d/checks/sh-exec-bit.js");
mn.mergeNarrowCases(F, "sh-exec-bit");
caseEnd();

caseBegin("merge-narrow-prompt-extraction", "hooks/pre-commit.d/checks/prompt-extraction.js");
mn.mergeNarrowCases(F, "prompt-extraction");
caseEnd();

caseBegin("merge-narrow-comment-block-size", "hooks/pre-commit.d/checks/comment-block-size.js");
mn.mergeNarrowCases(F, "comment-block-size");
caseEnd();
