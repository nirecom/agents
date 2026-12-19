#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/next-step, bin/workflow/lib/next-step/gate-mode.js, hooks/workflow-mark/reentry-approval-handler.js, hooks/workflow-state/reentry, hooks/workflow-run-tests/record-run.js
// Tags: TL2, step-reentry, reentry-limit, next-step, next-step-gate, sentinel, scope:issue-specific, pwsh-not-required
// #3143 S8/S9: a step at the reentry limit is held. Three run_tests failures hold run_tests and
// next-step's normal mode answers ACTION=blocked / REASON=reentry-limit with the approval sentinel
// in NEXT_HINT; a reentry_approval releases it. `next-step --gate` puts reentry-limit before the
// audit hint. The approval sentinel writes nothing when no step is held.
// The review-rounds preflight refusal of a held step is tests/bin/feature-2938-review-rounds.js t4-7.
// #3262: the approval is the permissions.ask prompt on the sentinel echo; the reason names step and kind.
// TL3 gap: a live model reading NEXT_HINT and asking the user is not exercised.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3143-reentry/fixture");
const { F } = X;
const E = X.env("f3143h");
after(() => { E.cleanup(); restore(); });

const A = require("../lib/accept-sentinel-fixture");
const TEXT = "the user approved one more pass";
// approve(sid, step, opts) — #3262: the sentinel with `step=<step> kind=reentry-approval[ over-limit] <text>`.
// opts.reason sends that text verbatim; opts.overLimit (default true) adds the over-limit marker.
function approve(sid, step, opts) {
  const o = opts || {};
  const reason = o.reason !== undefined ? o.reason
    : A.reason(step, "reentry-approval", { overLimit: o.overLimit !== false, text: TEXT });
  return X.runHandler(E, "hooks/workflow-mark/reentry-approval-handler.js", sid,
    `echo "<<WORKFLOW_REENTRY_APPROVED_${step}: ${reason}>>"`);
}
const where = (r) => `rc=${r.status} stdout=${r.stdout.slice(0, 600)} stderr=${r.stderr.slice(0, 300)}`;

// failRuns(sid, k) — k cycles of run_tests complete followed by a failed run through recordRun.
function failRuns(sid, k) {
  const { recordRun } = F.mod("hooks/workflow-run-tests/record-run.js");
  for (let i = 0; i < k; i++) {
    F.append(sid, [F.st("run_tests", "complete")]);
    recordRun({ sessionId: sid, exitCode: 1, triggerCommand: "bash tests/run-all.sh", outcomeInput: {}, hasProvenance: true });
  }
  // write_code is redone after the last failure, so next-step resumes run_tests (write-code-resume).
  F.append(sid, [F.st("write_code", "complete")]);
}
function runTestsSession(tag, k) {
  const sid = X.session(tag, "run_tests", []);
  F.writeIntent(sid);
  failRuns(sid, k);
  return sid;
}

caseBegin("run-tests-held-blocks-next-step", "bin/workflow/next-step");
test("control: two failures leave run_tests runnable", () => {
  const r = X.runNextStep(E, runTestsSession("two", 2));
  assert.notStrictEqual(r.kv.REASON, "reentry-limit", where(r));
  assert.notStrictEqual(r.kv.ACTION, "blocked", where(r));
});
test("three failures hold run_tests: ACTION=blocked, REASON=reentry-limit, approval sentinel in NEXT_HINT", () => {
  const sid = runTestsSession("three", 3);
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), true, "run_tests is held");
  const r = X.runNextStep(E, sid);
  assert.strictEqual(r.kv.ACTION, "blocked", where(r));
  assert.strictEqual(r.kv.REASON, "reentry-limit", where(r));
  assert.match(r.kv.NEXT_HINT || "", /<<WORKFLOW_REENTRY_APPROVED_run_tests: step=run_tests kind=reentry-approval over-limit /, where(r));
  assert.doesNotMatch(r.kv.NEXT_HINT || "", /accept-approval-dialog|answer=<seq>/, `the retired dialog CLI is gone (#3262): ${where(r)}`);
});
test("the approval sentinel records reentry_approval and releases the hold", () => {
  const sid = runTestsSession("approve", 3);
  const h = approve(sid, "run_tests");
  assert.strictEqual(h.handled, true);
  assert.deepStrictEqual(h.unapplied, [], h.unapplied.join("\n"));
  const rec = X.ofKind(sid, "reentry_approval", "run_tests");
  assert.strictEqual(rec.length, 1, JSON.stringify(rec));
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), false);
  const r = X.runNextStep(E, sid);
  assert.notStrictEqual(r.kv.REASON, "reentry-limit", where(r));
});
caseEnd();

caseBegin("approval-with-nothing-held", "hooks/workflow-mark/reentry-approval-handler.js");
test("the approval sentinel writes nothing when the step is not held", () => {
  const sid = runTestsSession("noheld", 1);
  const before = X.events(sid).length;
  const h = approve(sid, "run_tests", { overLimit: false });
  assert.strictEqual(h.handled, true, "the handler owns the sentinel");
  assert.ok(h.unapplied.length > 0, `pushUnapplied expected: ${JSON.stringify(h)}`);
  assert.strictEqual(X.events(sid).length, before, "nothing written");
});
caseEnd();

caseBegin("gate-reentry-limit-first", "bin/workflow/lib/next-step/gate-mode.js");
test("--gate on a held plan step: GATE_ACTION=audit-block with REASON reentry-limit; approval lifts it", () => {
  const sid = X.session("gate", "outline", []);
  F.writeIntent(sid);
  F.append(sid, [1, 2, 3].map((i) => X.reentryEv("outline", "audit-block", `audit:run-000${i}`)));
  const cfg = E.cfg({ CONFIRM_OUTLINE: "on" });
  const r = X.runNextStep(E, sid, cfg, ["--gate"]);
  assert.strictEqual(r.kv.GATE_ACTION, "audit-block", where(r));
  assert.match(r.kv.REASON || "", /reentry-limit/, where(r));
  assert.match(r.kv.GATE_HINT || "", /WORKFLOW_REENTRY_APPROVED_outline/, where(r));
  F.append(sid, [X.approvalEv("outline")]);
  const after2 = X.runNextStep(E, sid, cfg, ["--gate"]);
  assert.doesNotMatch(after2.kv.REASON || "", /reentry-limit/, where(after2));
});
caseEnd();

// seqd(list) — the events with seq 1..n, as the stream numbers them.
const seqd = (list) => list.map((e, i) => Object.assign({ seq: i + 1 }, e));
const re = (o) => Object.assign(X.reentryEv("detail", "reset", `reset:held-${Math.random()}`), o || {});
caseBegin("held-is-per-latest-reentry", "hooks/workflow-state/reentry");
test("#3267: an approval is the anchor — the count restarts, and the third reentry after it is held again", () => {
  const held = X.reentry("isReentryHeld");
  const ev = seqd([re(), re(), re(), X.approvalEv("detail")]);
  assert.strictEqual(held(ev, "detail"), false, "the approval releases the third reentry");
  assert.strictEqual(held(seqd([...ev, re()]), "detail"), false, "1 reentry after the anchor: not held");
  assert.strictEqual(held(seqd([...ev, re(), re()]), "detail"), false, "2 after the anchor: not held");
  assert.strictEqual(held(seqd([...ev, re(), re(), re()]), "detail"), true, "3 after the anchor: held again");
});
test("#3267: an approval before the limit is still an anchor; another step's approval is not", () => {
  const held = X.reentry("isReentryHeld");
  assert.strictEqual(held(seqd([re(), re(), X.approvalEv("detail"), re()]), "detail"), false, "1 after the anchor");
  assert.strictEqual(held(seqd([re(), re(), re(), X.approvalEv("outline")]), "detail"), true, "another step's approval");
});
test("#3267: a reset-gate-approved reentry is the anchor; 3 unapproved reentries after it hold again", () => {
  const held = X.reentry("isReentryHeld");
  const gated = re({ approved_by: "reset-gate", ask_seq: 1 });
  assert.strictEqual(held(seqd([re(), re(), gated]), "detail"), false, "approved_by on the latest releases it");
  assert.strictEqual(held(seqd([re(), re(), gated, re()]), "detail"), false, "1 after the gated reentry: not held");
  assert.strictEqual(held(seqd([re(), re(), gated, re(), re(), re()]), "detail"), true, "3 after it: held");
});
caseEnd();

// #3262: REENTRY_APPROVED carries `step=<step> kind=reentry-approval over-limit <text>`; the user's
// approval is the permission prompt on the echo. The approval carries the over-limit mark (no
// answer_seq). #3267: the approval is the step's anchor, so the step gets one more approval each time it is held.
caseBegin("approval-needs-accept-reason", "hooks/workflow-mark/reentry-approval-handler.js");
test("the accept reason writes one reentry_approval carrying the explanation and the over-limit mark", () => {
  const sid = runTestsSession("ans", 3);
  const h = approve(sid, "run_tests");
  assert.deepStrictEqual(h.unapplied, [], h.unapplied.join("\n"));
  const rec = X.ofKind(sid, "reentry_approval", "run_tests");
  assert.strictEqual(rec.length, 1, JSON.stringify(rec));
  assert.ok(String(rec[0].reason || "").includes(TEXT), `the explanation is recorded: ${rec[0].reason}`);
  assert.strictEqual(rec[0].answer_seq, undefined, "no answer_seq is written");
  assert.deepStrictEqual(A.overLimitMarks(sid, "run_tests").map((e) => [e.kind, e.accept]),
    [["reentry_approval", "reentry-approval"]], "exactly one over-limit mark, on the approval");
});
test("free text, a retired answer=<seq>, no over-limit marker, wrong step and wrong kind are refused and write nothing", () => {
  const FORM = /step=run_tests kind=reentry-approval/;
  const ROWS = [
    ["free text", { reason: "user agreed to retry" }, FORM],
    ["retired answer", { reason: "answer=12" }, FORM],
    ["no over-limit", { overLimit: false }, /over-limit/],
    ["wrong step", { reason: A.reason("review_tests", "reentry-approval", { overLimit: true }) }, null],
    ["wrong kind", { reason: A.reason("run_tests", "run-tests-unrunnable", { overLimit: true }) }, null],
  ];
  for (const [label, opts, re2] of ROWS) {
    const sid = runTestsSession(`ref-${label.replace(/[^a-z]/gi, "")}`, 3);
    const h = approve(sid, "run_tests", opts);
    assert.ok(h.unapplied.length > 0, `${label}: refused: ${JSON.stringify(h)}`);
    if (re2) assert.match(h.unapplied.join("\n"), re2, label);
    assert.deepStrictEqual(X.ofKind(sid, "reentry_approval"), [], `${label}: no approval`);
    assert.deepStrictEqual(A.overLimitMarks(sid, "run_tests"), [], `${label}: no over-limit mark`);
    assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), true, `${label}: still held`);
  }
});
test("#3267: after the first approval the step is held again only after 3 more reentries, and the second approval passes", () => {
  const sid = runTestsSession("twice", 3);
  assert.deepStrictEqual(approve(sid, "run_tests").unapplied, [], "the first over-limit approval passes");
  F.append(sid, [X.reentryEv("run_tests", "reset", "reset:twice-4")]);
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), false, "1 after the anchor: not held");
  const early = approve(sid, "run_tests");
  assert.ok(early.unapplied.length > 0, `not held, so the approval writes nothing: ${JSON.stringify(early)}`);
  assert.strictEqual(X.ofKind(sid, "reentry_approval", "run_tests").length, 1, "no early second approval");
  F.append(sid, [X.reentryEv("run_tests", "reset", "reset:twice-5"), X.reentryEv("run_tests", "reset", "reset:twice-6")]);
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), true, "control: 3 after the anchor, held again");
  const h = approve(sid, "run_tests");
  assert.deepStrictEqual(h.unapplied, [], `the second over-limit approval passes: ${h.unapplied.join("\n")}`);
  assert.doesNotMatch(h.messages.join("\n"), /split the rest|abort the workflow/i, "no split-or-abort text");
  assert.strictEqual(X.ofKind(sid, "reentry_approval", "run_tests").length, 2, "a second reentry_approval is written");
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), false, "released again");
});
caseEnd();

// #3262: answer_seq is no longer required on a reentry_approval; a legacy (#3249) one that carries it
// still passes.
caseBegin("reentry-event-error-answer-seq-optional", "hooks/workflow-state/reentry/record.js");
test("reentryEventError accepts a reentry_approval with or without answer_seq", () => {
  const err = F.need("hooks/workflow-state/reentry/record.js", "reentryEventError");
  const base = { kind: "reentry_approval", step: "run_tests", reason: "step=run_tests kind=reentry-approval over-limit ok",
    over_limit: true, accept: "reentry-approval", provenance: "declared", origin: "reentry-approval-sentinel" };
  assert.strictEqual(err(base), null, "an approval without answer_seq passes");
  assert.strictEqual(err(Object.assign({}, base, { answer_seq: 4 })), null, "a legacy approval with answer_seq passes");
});
caseEnd();
