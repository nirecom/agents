"use strict";
// Tests: bin/assemble-test-review-input.js
// Tags: TL2, review-tests, review-input, test-review-input-contract, fail-closed, scope:issue-specific, issue-2929
// #1993 S5 — the RT-2 input assembler: writes the 3-section contract file from the index, refuses
// unstaged/untracked tests (22), and leaves no stale output behind whenever it stops. The delta input, the
// records and exits 11 / 20 / 21 / 23 are in feature-1993-assemble-test-review-input-delta.js.
// Cases live in ./feature-1993-assemble-test-review-input/ (contract-cases).
// TL3 gap: a live /review-tests run reading the assembled file through codex.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const { after } = require("node:test");
const F = require("./feature-1993-assemble-test-review-input/fixture");
const C = require("./feature-1993-assemble-test-review-input/contract-cases");

const restore = isolate();
after(() => { F.cleanup(); restore(); });

caseBegin("writes-contract-from-index", "bin/assemble-test-review-input.js");
C.contractFromIndex();
caseEnd();

caseBegin("full-lists-paths-only", "bin/assemble-test-review-input.js");
C.fullListsPathsOnly();
caseEnd();

caseBegin("denied-names-are-withheld", "bin/assemble-test-review-input.js");
C.deniedNames();
caseEnd();

caseBegin("committed-added-and-empty-worktree","bin/assemble-test-review-input.js");
C.committedAndEmptyWorktree();
caseEnd();

caseBegin("refuses-unstaged-or-untracked-tests", "bin/assemble-test-review-input.js");
C.refusesUnstaged();
caseEnd();

caseBegin("deleted-tests-section", "bin/assemble-test-review-input.js");
C.deletedSection();
caseEnd();
