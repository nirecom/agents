"use strict";
// Tests: bin/finding-filing-gate, bin/lib/filing-instruction.js, bin/lib/filing-claim.js, hooks/lib/finding-approval/store.js
// Tags: TL2, bin, issue-create, confirm-gate, g0, finding-approval, jev, security, concurrency, fail-closed, table-driven, scope:issue-specific, issue-3329
// #3329: finding-filing-gate passes on an approval the user gave in this prompt — a typed command, an
// option of a filing dialog, or a text Jev reads as an approval — and spends it once. Approvals and
// texts are made by the real hooks; Jev is a loopback stand-in. Case bodies: feature-3329-filing-gate/.
// TL3 gap: what the real Jev service answers for real wordings, and a live AskUserQuestion dialog.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const restore = isolate();
const L = require("./feature-3329-filing-gate/lib");
const A = require("./feature-3329-filing-gate/approvals");
const T = require("./feature-3329-filing-gate/texts");
after(() => { L.stop(); L.W.cleanup(); restore(); });

caseBegin("approvals-are-spent-in-order", "bin/finding-filing-gate");
test("approvals-are-spent-in-order: the finding's own answer, then the unscoped command, then a text", () => A.consumptionOrder());
caseEnd();

caseBegin("own-approval-goes-before-a-newer-unscoped-one", "bin/finding-filing-gate");
test("own-approval-goes-before-a-newer-unscoped-one: the unscoped approval is left for another finding", () => A.ownApprovalLeavesUnscoped());
caseEnd();

caseBegin("approval-expires-after-two-hours", "hooks/lib/finding-approval/store.js");
test("approval-expires-after-two-hours: an approval works just before the limit and not after it", () => A.expiry());
caseEnd();

caseBegin("bundle-needs-the-exact-key-set", "hooks/lib/finding-approval/store.js");
test("bundle-needs-the-exact-key-set: only one record with exactly the bundle's keys passes", () => A.keySets());
caseEnd();

caseBegin("list-answer-approves-each-chosen-item", "bin/finding-filing-gate");
test("list-answer-approves-each-chosen-item: merged and single items of one answer are spent separately", () => A.listAnswerSlots());
caseEnd();

caseBegin("no-approval-makes-no-record-file", "bin/finding-filing-gate");
test("no-approval-makes-no-record-file: a bundle without approval defers and writes nothing", () => A.noRecordFileIsMade());
caseEnd();

caseBegin("two-gates-consume-once", "hooks/lib/finding-approval/store.js");
test("two-gates-consume-once: two gates about to spend one approval give one pass", () => A.twoGates());
caseEnd();

caseBegin("prompt-during-jev-wait-is-not-pass", "bin/finding-filing-gate");
test("prompt-during-jev-wait-is-not-pass: a user input that arrives while Jev is asked voids the approval", () => A.promptDuringJevWait());
caseEnd();

caseBegin("refusal-during-jev-wait-is-not-pass", "bin/finding-filing-gate");
test("refusal-during-jev-wait-is-not-pass: a dialog refused while Jev is asked voids the approval in words", () => A.refusalDuringJevWait());
caseEnd();

caseBegin("late-used-append-keeps-new-approval", "hooks/lib/finding-approval/store.js");
test("late-used-append-keeps-new-approval: a gate held over a new input does not spend the new approval", () => A.lateUsedAppend());
caseEnd();

caseBegin("used-append-failure-is-not-pass", "bin/finding-filing-gate");
test("used-append-failure-is-not-pass: an approval whose use cannot be written does not pass", () => A.usedAppendFailure());
caseEnd();

caseBegin("wrong-finding-key-does-not-approve-other-finding", "bin/finding-filing-gate");
test("wrong-finding-key-does-not-approve-other-finding: only the title shown in the dialog is approved", () => A.wrongFindingKey());
caseEnd();

caseBegin("approval-by-shown-title-passes-with-finding-keys", "bin/lib/filing-claim.js");
test("approval-by-shown-title-passes-with-finding-keys: with one finding key and with two", () => A.shownTitleWithKeys());
caseEnd();

caseBegin("missing-claim-uses-unscoped-approval-only", "bin/lib/filing-claim.js");
test("missing-claim-uses-unscoped-approval-only: /issue-create passes, a title approval does not", () => A.missingClaim());
caseEnd();

caseBegin("high-auto-spends-the-approval-first", "bin/finding-filing-gate");
test("high-auto-spends-the-approval-first: the auto pass still spends a matching approval", () => A.highSpendsFirst());
caseEnd();

caseBegin("high-auto-passes-when-text-unjudged", "bin/finding-filing-gate");
test("high-auto-passes-when-text-unjudged: a Jev timeout does not stop the auto pass", () => A.highUnjudgedPasses());
caseEnd();

caseBegin("high-auto-passes-when-consumption-fails", "bin/finding-filing-gate");
test("high-auto-passes-when-consumption-fails: write failure and a lost race both pass", () => A.highConsumptionFails());
caseEnd();

caseBegin("high-without-auto-condition-needs-approval", "bin/finding-filing-gate");
test("high-without-auto-condition-needs-approval: the same failures never pass without evidence", () => A.highNeedsApproval());
caseEnd();

caseBegin("unreadable-claim-is-confirm", "bin/lib/filing-claim.js");
test("unreadable-claim-is-confirm: a missing or broken claim confirms and spends nothing", () => A.unreadableClaim());
caseEnd();

caseBegin("texts-about-others-keep-the-approval", "bin/finding-filing-gate");
test("texts-about-others-keep-the-approval: A stays approved after texts to the dialogs of B, C and D", () => T.laterTextsForOthers());
caseEnd();

caseBegin("list-text-covers-only-shown-items", "bin/finding-filing-gate");
test("list-text-covers-only-shown-items: one text to the list approves each shown item once", () => T.listText());
caseEnd();

caseBegin("list-text-is-judged-item-by-item", "bin/lib/filing-instruction.js");
test("list-text-is-judged-item-by-item: file one, not the other approves only the one", () => T.mixedListText());
caseEnd();

caseBegin("list-text-approves-a-merged-item-by-its-exact-keys", "bin/lib/filing-instruction.js");
test("list-text-approves-a-merged-item-by-its-exact-keys: part of the keys or one more does not pass", () => T.mergedListText());
caseEnd();

caseBegin("approving-option-with-refusing-note-does-not-pass", "bin/lib/filing-instruction.js");
test("approving-option-with-refusing-note-does-not-pass: the option and the note are judged together", () => T.choiceWithRefusal());
caseEnd();

caseBegin("unjudged-newer-does-not-stop-older-approval", "bin/lib/filing-instruction.js");
test("unjudged-newer-does-not-stop-older-approval: unsure, unanswered and too-long newer texts", () => T.unjudgedNewer());
caseEnd();

caseBegin("other-finding-texts-do-not-block-approval", "bin/lib/filing-instruction.js");
test("other-finding-texts-do-not-block-approval: long texts to B's dialogs do not block A, and those limited to B do not reach Jev", () => T.otherTextsDoNotBlock());
caseEnd();

caseBegin("unjudged-text-is-reported", "bin/lib/filing-instruction.js");
test("unjudged-text-is-reported: off, failure, timeout, low confidence and length print text: unjudged", () => T.unjudgedReasons());
caseEnd();

caseBegin("plain-prompt-approves-a-titled-finding", "bin/lib/filing-instruction.js");
test("plain-prompt-approves-a-titled-finding: with a title it passes, without one it is unjudged", () => T.plainPrompt());
caseEnd();

caseBegin("empty-text-is-not-asked-and-does-not-pass", "bin/lib/filing-instruction.js");
test("empty-text-is-not-asked-and-does-not-pass: a context Jev would approve does not stand in for the words", () => T.emptyTextIsNotAsked());
caseEnd();

caseBegin("clear-refusal-is-not-unjudged", "bin/lib/filing-instruction.js");
test("clear-refusal-is-not-unjudged: a judged no prints no text: unjudged", () => T.refusalIsJudged());
caseEnd();

caseBegin("texts-about-others-are-not-unjudged", "bin/finding-filing-gate");
test("texts-about-others-are-not-unjudged: a text about B prints nothing for A", () => T.onlyOtherTexts());
caseEnd();

caseBegin("single-key-high-defer-is-unchanged", "bin/finding-filing-gate");
test("single-key-high-defer-is-unchanged: an unjudged text does not turn the defer into a confirm", () => T.highDeferStays());
caseEnd();
