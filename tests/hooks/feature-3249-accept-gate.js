#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/accept-gate.js, hooks/workflow-state/reentry/index.js
// Tags: TL1, accept-sentinel, reentry, accept-gate, over-limit, pure-function, table-driven, scope:issue-specific, pwsh-not-required
// #3262 (replaces the #3249 answer gate): the user's approval is the permissions.ask prompt on the accept
// sentinel echo, so acceptGate(events, {step, kind, reason}) checks only the reason
// `step=<step> kind=<kind>[ over-limit] <text>`: (1) the step matches, (2) the kind matches, (3) a held step
// needs the over-limit marker and an unused once-per-step over-limit allowance, and a step that is not held
// refuses the marker. A pass returns { display, mark }; mark is { over_limit: true, accept: kind } when held,
// {} otherwise, and stampOverLimit puts it on the handler batch's last event. overLimitUses counts
// over_limit events of a known accept kind (a legacy accept_answer_used included, accept_answer excluded)
// plus reset-gate approvals over the whole stream.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const A = require("../lib/accept-sentinel-fixture");
const GATE_MOD = "hooks/workflow-state/reentry/accept-gate.js";
const gate = (name) => F.need(GATE_MOD, name);

const STEP = "review_tests";
const ACC = "review-tests-warnings";
const TEXT = "the user accepted the remaining coverage gap";
const RE = (step, extra) => Object.assign({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3249",
  provenance: "declared", origin: "fixture-3249" }, extra || {});
const BOUNDARY = F.cycleBoundary(1);
// A #3262 over-limit use: the gate's mark on the handler's last event (here a step_status).
const MARKED = (step, accept) => ({ kind: "step_status", step: step || STEP, status: "complete", over_limit: true,
  accept: accept || ACC, provenance: "declared", origin: "fixture-3262" });
const APPROVAL = (step) => ({ kind: "reentry_approval", step, reason: "step=x kind=reentry-approval over-limit ok",
  over_limit: true, accept: "reentry-approval", provenance: "declared", origin: "reentry-approval-sentinel" });
// Legacy #3249 records: an answer, its over-limit use, a reentry_approval naming the answer.
const ANS = (o) => A.answerEvent(Object.assign({ step: STEP, accept: ACC }, o));
const USED = (seq, overLimit, step, accept) => A.usedEvent(seq, { step: step || STEP, accept: accept || ACC, overLimit });
const LEGACY_APPROVAL = (step, seq) => ({ kind: "reentry_approval", step, reason: "answer#4: fixture", answer_seq: seq,
  provenance: "declared", origin: "reentry-approval-sentinel" });
// stream(list) — the events with contiguous seq and at, as the state file holds them.
const stream = (list) => list.map((e, i) => Object.assign({ at: F.isoAt(i) }, e, { seq: i + 1 }));
const held = (step) => [RE(step || STEP), RE(step || STEP), RE(step || STEP)];
const R = (o) => A.reason(o && o.step || STEP, o && o.kind || ACC, Object.assign({ text: TEXT }, o || {}));
const args = (o) => ({ step: STEP, kind: ACC, reason: R(o) });
const refuse = (events, a, re, label) => {
  const r = gate("acceptGate")(events, a);
  assert.ok(r && typeof r.error === "string" && r.error.length > 0, `${label}: refused with an error: ${JSON.stringify(r)}`);
  assert.ok(r.mark === undefined && r.display === undefined, `${label}: a refusal carries no mark or display`);
  if (re) assert.match(r.error, re, `${label}: error text`);
  return r;
};

caseBegin("gate-refuses-each-check", "hooks/workflow-state/reentry/accept-gate.js");
test("each check refuses on its own (table-driven): form, step, kind, over-limit held/not held", () => {
  const plain = stream([F.st("workflow_init", "complete")]);
  const hl = stream(held());
  assert.ok(!gate("acceptGate")(plain, args()).error, "control: a plain reason on a step that is not held passes");
  assert.ok(!gate("acceptGate")(hl, args({ overLimit: true })).error, "control: an over-limit reason on a held step passes");
  const FORM = /step=review_tests kind=review-tests-warnings/;
  const ROWS = [ // [label, events, gate args, error pattern]
    ["free text", plain, { step: STEP, kind: ACC, reason: TEXT }, FORM],
    ["retired answer=<seq>", plain, { step: STEP, kind: ACC, reason: "answer=12" }, FORM],
    ["explanation too short", plain, args({ text: "ab" }), null],
    ["explanation only spaces", plain, { step: STEP, kind: ACC, reason: `step=${STEP} kind=${ACC}    ` }, null],
    ["kind before step", plain, { step: STEP, kind: ACC, reason: `kind=${ACC} step=${STEP} ${TEXT}` }, null],
    ["step differs", plain, args({ step: "run_tests" }), /step/],
    ["kind differs", plain, args({ kind: "run-tests-unrunnable" }), /kind/],
    ["held step, no over-limit marker", hl, args(), /over-limit/],
    ["not held, over-limit marker", plain, args({ overLimit: true }), /over-limit/],
  ];
  for (const [label, events, a, re] of ROWS) refuse(events, a, re, label);
  const r = refuse(plain, { step: STEP, kind: ACC, reason: TEXT }, null, "free text hint");
  assert.doesNotMatch(r.error, /accept-approval-dialog/, `the retired dialog CLI is not named: ${r.error}`);
});
caseEnd();

caseBegin("gate-pass-returns-display-and-mark", "hooks/workflow-state/reentry/accept-gate.js");
test("a pass returns display (the explanation, no >) and mark: {} when not held, {over_limit, accept} when held", () => {
  const acceptGate = gate("acceptGate");
  const r1 = acceptGate(stream([F.st("workflow_init", "complete"), BOUNDARY]), args());
  assert.ok(!r1.error, JSON.stringify(r1));
  assert.ok(typeof r1.display === "string" && r1.display.includes(TEXT), `display carries the explanation: ${r1.display}`);
  assert.deepStrictEqual(r1.mark, {}, "not held: no mark");
  const r2 = acceptGate(stream(held()), args({ overLimit: true }));
  assert.ok(!r2.error, JSON.stringify(r2));
  assert.deepStrictEqual(r2.mark, { over_limit: true, accept: ACC }, "held: the over-limit mark names the kind");
  assert.ok(r2.display.includes(TEXT) && !r2.display.includes(">"), `display carries no > (reentry_approval reason rule): ${r2.display}`);
});
test("another step's hold does not make this step held", () => {
  const ev = stream([RE(STEP), RE(STEP), ...held("outline")]);
  const r = gate("acceptGate")(ev, args());
  assert.ok(!r.error, JSON.stringify(r));
  assert.deepStrictEqual(r.mark, {});
  refuse(ev, args({ overLimit: true }), /over-limit/, "over-limit marker while only another step is held");
});
caseEnd();

caseBegin("stamp-over-limit-on-last-event", "hooks/workflow-state/reentry/accept-gate.js");
test("stampOverLimit puts the mark on the batch's last event only; an empty mark or batch changes nothing", () => {
  const stamp = gate("stampOverLimit");
  const mark = { over_limit: true, accept: ACC };
  const batch = [F.st(STEP, "in_progress"), F.st(STEP, "complete")];
  const out = stamp(batch, { mark }) || batch;
  assert.strictEqual(out[out.length - 1].over_limit, true, `last event marked: ${JSON.stringify(out)}`);
  assert.strictEqual(out[out.length - 1].accept, ACC);
  assert.strictEqual(out[0].over_limit, undefined, "earlier events are not marked");
  const plain = [F.st(STEP, "complete")];
  const out2 = stamp(plain, { mark: {} }) || plain;
  assert.strictEqual(out2[0].over_limit, undefined, "an empty mark stamps nothing");
  assert.doesNotThrow(() => stamp([], { mark }), "an empty batch is left alone");
});
caseEnd();

caseBegin("gate-refuses-second-over-limit-approval", "hooks/workflow-state/reentry/accept-gate.js");
test("the second over-limit approval of a step is refused: after a mark, a reset-gate, a reentry_approval, a legacy use, across a cycle_boundary", () => {
  const ROWS = [
    ["(a) after a #3262 over-limit mark", [...held(), MARKED(), RE(STEP)]],
    ["(b) after a reset-gate approval", [...held(), RE(STEP, { approved_by: "reset-gate", ask_seq: 3 }), RE(STEP)]],
    ["(c) after a reentry_approval", [...held(), APPROVAL(STEP), RE(STEP)]],
    ["(d) after a legacy accept_answer_used", [...held(), ANS({ overLimit: true }), USED(4, true), RE(STEP)]],
    ["(e) across a cycle_boundary", [...held(), MARKED(), BOUNDARY, RE(STEP)]],
  ];
  for (const [label, list] of ROWS) {
    const ev = stream(list);
    assert.strictEqual(F.need("hooks/workflow-state/reentry", "isReentryHeld")(ev, STEP), true, `${label}: control: the step is held`);
    const r = refuse(ev, args({ overLimit: true }), /abort/i, label);
    assert.match(r.error, /PR/, `${label}: names splitting into another PR: ${r.error}`);
  }
});
caseEnd();

caseBegin("over-limit-uses-counts-once", "hooks/workflow-state/reentry/accept-gate.js");
test("overLimitUses: marks, legacy uses and reset-gate approvals over the whole stream; accept_answer never counts", () => {
  const overLimitUses = gate("overLimitUses");
  const ROWS = [ // [label, events, expected]
    ["none yet", [...held()], 0],
    ["a #3262 mark", [...held(), MARKED()], 1],
    ["a reentry_approval carrying the mark", [...held(), APPROVAL(STEP)], 1],
    ["a reset-gate approval", [...held(), RE(STEP, { approved_by: "reset-gate", ask_seq: 3 })], 1],
    ["a legacy over-limit accept_answer_used", [...held(), ANS({ overLimit: true }), USED(4, true)], 1],
    ["a legacy under-limit use", [...held(), ANS({}), USED(4, false)], 0],
    ["a lone over-limit accept_answer", [...held(), ANS({ overLimit: true })], 0],
    ["a legacy reentry_approval and its use count once", [...held(), ANS({ accept: "reentry-approval", overLimit: true }),
      LEGACY_APPROVAL(STEP, 4), USED(4, true, STEP, "reentry-approval")], 1],
    ["a cycle_boundary does not reset the count", [...held(), MARKED(), BOUNDARY], 1],
    ["another step's mark", [...held(), MARKED("outline")], 0],
    ["an over_limit event of an unknown accept kind", [...held(), MARKED(STEP, "not-an-accept-kind")], 0],
  ];
  for (const [label, list, n] of ROWS) assert.strictEqual(overLimitUses(stream(list), STEP), n, label);
});
caseEnd();

caseBegin("reentry-index-re-exports-gate", "hooks/workflow-state/reentry/index.js");
test("the reentry module re-exports acceptGate, overLimitUses, stampOverLimit; OVER_LIMIT_PER_STEP is 1; the dialog parts are gone", () => {
  const idx = F.need("hooks/workflow-state/reentry");
  assert.strictEqual(idx.acceptGate, gate("acceptGate"));
  assert.strictEqual(idx.overLimitUses, gate("overLimitUses"));
  assert.strictEqual(idx.stampOverLimit, gate("stampOverLimit"));
  assert.strictEqual(idx.OVER_LIMIT_PER_STEP, 1);
  const mod = F.need(GATE_MOD);
  for (const gone of ["DIALOG_CLI", "ANSWER_REF_RE", "parseAnswerRef", "answerRefHint", "answerUnusableReason", "usedEventOf"]) {
    assert.strictEqual(mod[gone], undefined, `${gone} is removed`);
  }
});
caseEnd();

caseBegin("parse-accept-reason", "hooks/workflow-state/reentry/accept-gate.js");
test("parseAcceptReason reads step, kind, over-limit and the explanation; anything else is null", () => {
  const parse = gate("parseAcceptReason");
  const p = parse(`step=${STEP} kind=${ACC} over-limit ${TEXT}`);
  assert.ok(p, "parsed");
  assert.strictEqual(p.step, STEP);
  assert.strictEqual(p.kind, ACC);
  assert.strictEqual(p.overLimit, true);
  assert.ok(String(p.text || p.explanation || "").includes(TEXT), JSON.stringify(p));
  assert.strictEqual(parse(`step=${STEP} kind=${ACC} ${TEXT}`).overLimit, false, "no marker: overLimit false");
  for (const bad of [TEXT, "answer=12", `step=${STEP} kind=${ACC}`, `step=${STEP} kind=${ACC} ab`, `step= kind=${ACC} ${TEXT}`, ""]) {
    assert.ok(!parse(bad), `refused: ${JSON.stringify(bad)}`);
  }
});
test("acceptSentinelHint names the standalone echo with step, kind and the over-limit marker when asked", () => {
  const hint = gate("acceptSentinelHint");
  const plain = String(hint(ACC, STEP, { overLimit: false }));
  assert.match(plain, /step=review_tests kind=review-tests-warnings/, plain);
  assert.doesNotMatch(plain, /over-limit/, `no marker when not held: ${plain}`);
  assert.match(String(hint(ACC, STEP, { overLimit: true })), /kind=review-tests-warnings over-limit/);
  assert.doesNotMatch(plain, /accept-approval-dialog|answer=/, `no retired form: ${plain}`);
});
test("acceptSentinelHint without the third argument states when to add over-limit", () => {
  const omitted = String(gate("acceptSentinelHint")(ACC, STEP));
  assert.match(omitted, /with over-limit after the kind only when the step is held at the reentry limit/, omitted);
  assert.doesNotMatch(omitted, /kind=review-tests-warnings over-limit/, `the echo form carries no marker: ${omitted}`);
});
caseEnd();
