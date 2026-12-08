#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/accept-gate.js, hooks/workflow-state/reentry/index.js
// Tags: TL1, accept-answer, reentry, accept-gate, over-limit, pure-function, table-driven, scope:issue-specific, pwsh-not-required
// #3249 S3: acceptGate(events, {step, accept, answerSeq}) lets an accept sentinel through only on a
// human accept_answer of the same step and accept kind, recorded after the last cycle_boundary and
// not yet consumed; a held step further needs an over-limit answer and an unused once-per-step
// over-limit allowance (overLimitUses counts over-limit accept_answer_used and reset-gate approvals
// over the whole stream, a reentry_approval once). A pass returns the usedEvent and the display text.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const A = require("../lib/accept-answer-fixture");
const GATE_MOD = "hooks/workflow-state/reentry/accept-gate.js";
const gate = (name) => F.need(GATE_MOD, name);

const STEP = "review_tests";
const ACC = "review-tests-warnings";
const RE = (step, extra) => Object.assign({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3249",
  provenance: "declared", origin: "fixture-3249" }, extra || {});
const ANS = (o) => A.answerEvent(Object.assign({ step: STEP, accept: ACC }, o));
const USED = (seq, overLimit, step) => A.usedEvent(seq, { step: step || STEP, accept: ACC, overLimit });
const BOUNDARY = F.cycleBoundary(1);
const APPROVAL = (step, answerSeq) => ({ kind: "reentry_approval", step, reason: "answer#1: fixture", answer_seq: answerSeq,
  provenance: "declared", origin: "reentry-approval-sentinel" });
// stream(list) — the events with contiguous seq and at, as the state file holds them.
const stream = (list) => list.map((e, i) => Object.assign({ at: F.isoAt(i) }, e, { seq: i + 1 }));
const held = (step) => [RE(step || STEP), RE(step || STEP), RE(step || STEP)];
// seqOf(events, pred) — the seq of the last event matching pred.
const seqOf = (events, pred) => events.filter(pred).reduce((m, e) => Math.max(m, e.seq), 0);
const lastAnswer = (events) => seqOf(events, (e) => e.kind === "accept_answer");
const refuse = (events, args, re, label) => {
  const r = gate("acceptGate")(events, args);
  assert.ok(r && typeof r.error === "string" && r.error.length > 0, `${label}: refused with an error: ${JSON.stringify(r)}`);
  assert.ok(!r.usedEvent, `${label}: a refusal carries no usedEvent`);
  if (re) assert.match(r.error, re, `${label}: error text`);
  return r;
};

caseBegin("gate-refuses-each-check", "hooks/workflow-state/reentry/accept-gate.js");
test("each S3 check refuses on its own (table-driven): seq, kind, step, accept, window, consumed, over_limit", () => {
  const base = stream([F.st("workflow_init", "complete"), ANS({})]);
  const seq = lastAnswer(base);
  assert.ok(!gate("acceptGate")(base, { step: STEP, accept: ACC, answerSeq: seq }).error, "control: the plain answer passes");
  const ROWS = [
    ["answerSeq a string", base, { answerSeq: String(seq) }],
    ["answerSeq not an integer", base, { answerSeq: seq + 0.5 }],
    ["answerSeq missing", base, { answerSeq: undefined }],
    ["no event at that seq", base, { answerSeq: 99 }],
    ["the seq names another kind", base, { answerSeq: 1 }],
    ["step differs", base, { step: "run_tests" }],
    ["accept differs", base, { accept: "run-tests-unrunnable" }],
    ["answer before the last cycle_boundary", stream([ANS({}), BOUNDARY]), { answerSeq: 1 }],
    ["answer already consumed", stream([ANS({}), USED(1, false)]), { answerSeq: 1 }],
    ["held step, answer without over_limit", stream([...held(), ANS({ overLimit: false })]), { answerSeq: 4 }],
  ];
  for (const [label, events, over] of ROWS) {
    refuse(events, Object.assign({ step: STEP, accept: ACC, answerSeq: seq }, over), null, label);
  }
  refuse(stream([...held(), ANS({ overLimit: false })]), { step: STEP, accept: ACC, answerSeq: 4 },
    /accept-approval-dialog/, "held without over_limit points at the dialog CLI");
  // Same step and accept as the request, so only the kind check can refuse it.
  refuse(stream([ANS({}), USED(1, false)]), { step: STEP, accept: ACC, answerSeq: 2 },
    /is not an accept_answer/, "the seq names an accept_answer_used of the same step and accept");
});
caseEnd();

caseBegin("gate-pass-returns-used-event-and-display", "hooks/workflow-state/reentry/accept-gate.js");
test("a pass returns the answer, usedEvent {kind, answer_seq, step, accept, over_limit: held} and display", () => {
  const acceptGate = gate("acceptGate");
  const plain = stream([F.st("workflow_init", "complete"), F.cycleBoundary(1), ANS({})]);
  const s1 = lastAnswer(plain);
  const r1 = acceptGate(plain, { step: STEP, accept: ACC, answerSeq: s1 });
  assert.ok(!r1.error, JSON.stringify(r1));
  assert.strictEqual(r1.answer.seq, s1, "the answer event");
  assert.deepStrictEqual(r1.usedEvent, { kind: "accept_answer_used", answer_seq: s1, step: STEP, accept: ACC, over_limit: false });
  assert.strictEqual(r1.display, `answer#${s1}: ${plain[s1 - 1].question}`);
  const hl = stream([...held(), ANS({ overLimit: true })]);
  const s2 = lastAnswer(hl);
  const r2 = acceptGate(hl, { step: STEP, accept: ACC, answerSeq: s2 });
  assert.ok(!r2.error, JSON.stringify(r2));
  assert.strictEqual(r2.usedEvent.over_limit, true, "held: the use is an over-limit use");
  assert.strictEqual(r2.display, `answer#${s2}: ${hl[s2 - 1].question}`);
  assert.ok(!r2.display.includes(">"), "display carries no > (reentry_approval reason rule)");
});
caseEnd();

caseBegin("gate-not-held-ignores-over-limit", "hooks/workflow-state/reentry/accept-gate.js");
test("a step below the limit passes whatever over_limit the answer carries; another step's hold does not count", () => {
  const acceptGate = gate("acceptGate");
  for (const overLimit of [false, true]) {
    const ev = stream([RE(STEP), RE(STEP), ...held("outline"), ANS({ overLimit })]);
    const r = acceptGate(ev, { step: STEP, accept: ACC, answerSeq: lastAnswer(ev) });
    assert.ok(!r.error, `over_limit=${overLimit}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.usedEvent.over_limit, false, "not held: not an over-limit use");
  }
});
caseEnd();

caseBegin("gate-refuses-second-over-limit-approval", "hooks/workflow-state/reentry/accept-gate.js");
test("the second over-limit approval of a step is refused: after an accept, a reset-gate, a reentry_approval, across a cycle_boundary", () => {
  const exhausted = /abort/i;
  const ROWS = [
    ["(a) a second over-limit accept", [...held(), ANS({ overLimit: true }), USED(4, true), ANS({ overLimit: true })]],
    ["(b) after a reset-gate approval", [...held(), RE(STEP, { approved_by: "reset-gate", ask_seq: 3 }), RE(STEP), ANS({ overLimit: true })]],
    ["(c) after a reentry_approval", [...held(), ANS({ accept: "reentry-approval", overLimit: true }), APPROVAL(STEP, 4),
      Object.assign(USED(4, true), { accept: "reentry-approval" }), RE(STEP), ANS({ overLimit: true })]],
    ["(d) across a cycle_boundary", [...held(), ANS({ overLimit: true }), USED(4, true), BOUNDARY, RE(STEP), ANS({ overLimit: true })]],
  ];
  for (const [label, list] of ROWS) {
    const ev = stream(list);
    assert.strictEqual(F.need("hooks/workflow-state/reentry", "isReentryHeld")(ev, STEP), true, `${label}: control: the step is held`);
    const r = refuse(ev, { step: STEP, accept: ACC, answerSeq: lastAnswer(ev) }, exhausted, label);
    assert.match(r.error, /PR/, `${label}: names splitting into another PR: ${r.error}`);
  }
});
caseEnd();

caseBegin("over-limit-uses-counts-once", "hooks/workflow-state/reentry/accept-gate.js");
test("overLimitUses: over-limit uses and reset-gate approvals over the whole stream; a reentry_approval counts once", () => {
  const overLimitUses = gate("overLimitUses");
  assert.strictEqual(overLimitUses(stream([...held()]), STEP), 0, "none yet");
  assert.strictEqual(overLimitUses(stream([...held(), ANS({}), USED(4, false)]), STEP), 0, "an under-limit use does not count");
  assert.strictEqual(overLimitUses(stream([...held(), ANS({ overLimit: true }), USED(4, true)]), STEP), 1, "an over-limit use");
  assert.strictEqual(overLimitUses(stream([...held(), RE(STEP, { approved_by: "reset-gate", ask_seq: 3 })]), STEP), 1, "a reset-gate approval");
  const viaApproval = stream([...held(), ANS({ accept: "reentry-approval", overLimit: true }), APPROVAL(STEP, 4),
    Object.assign(USED(4, true), { accept: "reentry-approval" })]);
  assert.strictEqual(overLimitUses(viaApproval, STEP), 1, "a reentry_approval and its accept_answer_used count once");
  assert.strictEqual(overLimitUses(stream([...held(), ANS({ overLimit: true }), USED(4, true), BOUNDARY]), STEP), 1,
    "a cycle_boundary does not reset the count");
  assert.strictEqual(overLimitUses(stream([...held(), ANS({ overLimit: true }), USED(4, true, "outline")]), STEP), 0,
    "another step's use is not this step's");
});
caseEnd();

caseBegin("gate-window-is-last-boundary", "hooks/workflow-state/reentry/accept-gate.js");
test("with two cycle_boundary events, an answer between them belongs to the old cycle; only one after the last passes", () => {
  const ev = stream([ANS({}), F.cycleBoundary(1), ANS({}), F.cycleBoundary(2), ANS({})]);
  const answers = ev.filter((e) => e.kind === "accept_answer").map((e) => e.seq);
  assert.deepStrictEqual(answers, [1, 3, 5], "control: answers at 1, 3, 5; boundaries at 2, 4");
  refuse(ev, { step: STEP, accept: ACC, answerSeq: 1 }, /predates the last cycle boundary/, "before both boundaries");
  refuse(ev, { step: STEP, accept: ACC, answerSeq: 3 }, /predates the last cycle boundary/, "between boundary 1 and boundary 2");
  const r = gate("acceptGate")(ev, { step: STEP, accept: ACC, answerSeq: 5 });
  assert.ok(!r.error, `after the last boundary: ${JSON.stringify(r)}`);
  assert.strictEqual(r.usedEvent.answer_seq, 5);
});
caseEnd();

caseBegin("reentry-index-re-exports-gate","hooks/workflow-state/reentry/index.js");
test("the reentry module re-exports acceptGate and overLimitUses; OVER_LIMIT_PER_STEP is 1", () => {
  const idx = F.need("hooks/workflow-state/reentry");
  assert.strictEqual(idx.acceptGate, gate("acceptGate"));
  assert.strictEqual(idx.overLimitUses, gate("overLimitUses"));
  assert.strictEqual(idx.OVER_LIMIT_PER_STEP, 1);
});
caseEnd();

caseBegin("gate-refuses-answer-stale-after-reentry", "hooks/workflow-state/reentry/accept-gate.js");
test("a step_reentry of the same step after the answer makes it stale; another step's reentry does not", () => {
  const stale = stream([F.st("workflow_init", "complete"), ANS({}), RE(STEP)]);
  const r = refuse(stale, { step: STEP, accept: ACC, answerSeq: 2 }, /stale/i, "same-step reentry after the answer");
  assert.match(r.error, /accept-approval-dialog/, `names the re-issue CLI: ${r.error}`);
  const other = stream([F.st("workflow_init", "complete"), ANS({}), RE("run_tests")]);
  const ok = gate("acceptGate")(other, { step: STEP, accept: ACC, answerSeq: 2 });
  assert.ok(!ok.error, `another step's reentry is no refusal: ${JSON.stringify(ok)}`);
  const before = stream([F.st("workflow_init", "complete"), RE(STEP), ANS({})]);
  assert.ok(!gate("acceptGate")(before, { step: STEP, accept: ACC, answerSeq: 3 }).error, "a reentry before the answer is no refusal");
});
caseEnd();

caseBegin("gate-refuses-superseded-answer", "hooks/workflow-state/reentry/accept-gate.js");
test("a newer accept_answer of the same step and accept supersedes the older; another accept kind does not", () => {
  const two = stream([F.st("workflow_init", "complete"), ANS({}), ANS({})]);
  const r = refuse(two, { step: STEP, accept: ACC, answerSeq: 2 }, /supersed|newer/i, "the older of two answers");
  assert.match(r.error, /accept-approval-dialog/, `names the re-issue CLI: ${r.error}`);
  const newest = gate("acceptGate")(two, { step: STEP, accept: ACC, answerSeq: 3 });
  assert.ok(!newest.error, `the newest answer passes: ${JSON.stringify(newest)}`);
  assert.strictEqual(newest.usedEvent.answer_seq, 3);
  const mixed = stream([F.st("workflow_init", "complete"), ANS({}), ANS({ accept: "run-tests-unrunnable" })]);
  const older = gate("acceptGate")(mixed, { step: STEP, accept: ACC, answerSeq: 2 });
  assert.ok(!older.error, `a newer answer of another accept kind does not supersede: ${JSON.stringify(older)}`);
  const otherStep = stream([F.st("workflow_init", "complete"), ANS({}), ANS({ step: "run_tests" })]);
  assert.ok(!gate("acceptGate")(otherStep, { step: STEP, accept: ACC, answerSeq: 2 }).error,
    "a newer answer of another step does not supersede");
});
caseEnd();
