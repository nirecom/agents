"use strict";
// tests/bin/feature-3198-consult.js
// Tests: bin/worktree-notes-triage.js, bin/worktree-notes-triage/consult/index.js, bin/worktree-notes-triage/consult/candidates.js, bin/worktree-notes-triage/consult/reply.js, bin/worktree-notes-triage/consult/plan.js
// Tags: TL2, worktree-notes, triage, cli, subprocess, notes-promotion, follow-up-consultation, pm-session, bundle-approval, sanitization, untrusted-input, security, fail-open, issue-3198, scope:issue-specific, tag-injection
// #3198 Step H: `consult prepare | resolve | dialog` driven as a real subprocess; gh, pm-state and
// peer-msg are stubs (feature-3198-consult/fixture.js). Dispatch only; the parts live in the folder.
// TL3 gap (category: skill-orchestration): a live PM answering through peer-msg and the session
// waiting / resuming on the reply are not driven here.

const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const P = require("./feature-3198-consult/prepare");
const R = require("./feature-3198-consult/resolve");
const D = require("./feature-3198-consult/dialog");
const N = require("./feature-3198-consult/neutralize");

caseBegin("prepare-sanitizes-the-message-and-sends-only-final-list-candidates", "bin/worktree-notes-triage/consult/candidates.js");
test("prepare-sanitizes-the-message-and-sends-only-final-list-candidates", P.sanitizedMessage);
caseEnd();

caseBegin("prepare-prints-the-wait-contract-and-writes-the-record", "bin/worktree-notes-triage/consult/index.js");
test("prepare-prints-the-wait-contract-and-writes-the-record", P.outputsAndRecord);
caseEnd();

caseBegin("prepare-zero-or-two-owners-is-pm-absent-without-a-send", "bin/worktree-notes-triage/consult/index.js");
test("prepare-zero-or-two-owners-is-pm-absent-without-a-send", P.absentCases);
caseEnd();

caseBegin("resolve-refuses-without-a-complete-self-judgment", "bin/worktree-notes-triage/consult/reply.js");
test("resolve-refuses-without-a-complete-self-judgment", R.selfRequired);
caseEnd();

caseBegin("resolve-pm-absent-self-group-becomes-a-bundle", "bin/worktree-notes-triage/consult/plan.js");
test("resolve-pm-absent-self-group-becomes-a-bundle", R.selfGroupBecomesBundle);
caseEnd();

caseBegin("resolve-exclusion-needs-a-table-basis-and-never-a-high", "bin/worktree-notes-triage/consult/reply.js");
test("resolve-exclusion-needs-a-table-basis-and-never-a-high", R.exclusionRules);
caseEnd();

caseBegin("resolve-grouping-rules-class-cap-and-merge", "bin/worktree-notes-triage/consult/plan.js");
test("resolve-grouping-rules-class-cap-and-merge", R.groupingRules);
caseEnd();

caseBegin("resolve-pm-beats-self-and-unverified-reply-is-no-reply", "bin/worktree-notes-triage/consult/plan.js");
test("resolve-pm-beats-self-and-unverified-reply-is-no-reply", R.precedenceAndVerify);
caseEnd();

caseBegin("resolve-ineligible-placement-drops-only-the-placement", "bin/worktree-notes-triage/consult/plan.js");
test("resolve-ineligible-placement-drops-only-the-placement", R.placementDropped);
caseEnd();

caseBegin("resolve-second-run-is-a-no-op-after-the-consumed-mark", "bin/worktree-notes-triage/consult/index.js");
test("resolve-second-run-is-a-no-op-after-the-consumed-mark", R.consumedMark);
caseEnd();

caseBegin("dialog-add-single-high-goes-last-and-approves-its-key", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-add-single-high-goes-last-and-approves-its-key", D.addSingleGoesLast);
caseEnd();

caseBegin("dialog-cap-is-counted-after-merging-and-a-bundle-approves-its-set", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-cap-is-counted-after-merging-and-a-bundle-approves-its-set", D.capCountsAfterMerge);
caseEnd();

caseBegin("dialog-never-asks-a-one-option-question", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-never-asks-a-one-option-question", D.lonelyOptionGetsNoFile);
caseEnd();

caseBegin("dialog-is-shown-whenever-an-option-exists", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-is-shown-whenever-an-option-exists", D.alwaysShown);
caseEnd();

caseBegin("dialog-labels-stay-within-the-cap-and-differ", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-labels-stay-within-the-cap-and-differ", D.longLabel);
caseEnd();

caseBegin("dialog-selections-give-each-label-its-own-arguments", "bin/worktree-notes-triage/consult/plan.js");
test("dialog-selections-give-each-label-its-own-arguments", D.selectionsMapLabels);
caseEnd();

caseBegin("dialog-is-not-printed-without-its-issued-record", "bin/worktree-notes-triage/consult/index.js");
test("dialog-is-not-printed-without-its-issued-record", D.unwritableIssuedRecord);
caseEnd();

caseBegin("candidate-key-ignores-key-shaped-body-text", "bin/worktree-notes-triage/consult/candidates.js");
test("candidate-key-ignores-key-shaped-body-text", N.candidateKeys);
caseEnd();

caseBegin("dialog-option-approves-only-its-own-keys", "bin/worktree-notes-triage/consult/index.js");
test("dialog-option-approves-only-its-own-keys", N.dialogApprovals);
caseEnd();
