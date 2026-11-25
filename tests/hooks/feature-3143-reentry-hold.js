#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/next-step, bin/workflow/lib/next-step/gate-mode.js, hooks/workflow-mark/reentry-approval-handler.js, hooks/workflow-state/reentry, hooks/workflow-run-tests/record-run.js
// Tags: TL2, step-reentry, reentry-limit, next-step, next-step-gate, sentinel, scope:issue-specific, pwsh-not-required
// #3143 S8/S9: a step at the reentry limit is held. Three run_tests failures hold run_tests and
// next-step's normal mode answers ACTION=blocked / REASON=reentry-limit with the approval sentinel
// in NEXT_HINT; a reentry_approval releases it. `next-step --gate` puts reentry-limit before the
// audit hint. The approval sentinel writes nothing when no step is held.
// The review-rounds preflight refusal of a held step is tests/bin/feature-2938-review-rounds.js t4-7.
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

const approve = (sid, step) => X.runHandler(E, "hooks/workflow-mark/reentry-approval-handler.js", sid,
  `echo "<<WORKFLOW_REENTRY_APPROVED_${step}: user agreed to retry>>"`);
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
  assert.match(r.kv.NEXT_HINT || "", /<<WORKFLOW_REENTRY_APPROVED_run_tests: \{reason\}>>/, where(r));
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
  const h = approve(sid, "run_tests");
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
test("an approval releases one reentry: a fourth reentry after it is held again", () => {
  const held = X.reentry("isReentryHeld");
  const ev = seqd([re(), re(), re(), X.approvalEv("detail")]);
  assert.strictEqual(held(ev, "detail"), false, "the approval releases the third reentry");
  assert.strictEqual(held(seqd([...ev, re()]), "detail"), true, "the fourth reentry is held again");
});
test("an approval older than the latest reentry does not release it", () => {
  const held = X.reentry("isReentryHeld");
  assert.strictEqual(held(seqd([re(), re(), X.approvalEv("detail"), re()]), "detail"), true);
  assert.strictEqual(held(seqd([re(), re(), re(), X.approvalEv("outline")]), "detail"), true, "another step's approval");
});
test("a reset-gate-approved reentry is released, and an unapproved one after it is held", () => {
  const held = X.reentry("isReentryHeld");
  const gated = re({ approved_by: "reset-gate", ask_seq: 1 });
  assert.strictEqual(held(seqd([re(), re(), gated]), "detail"), false, "approved_by on the latest releases it");
  assert.strictEqual(held(seqd([re(), re(), gated, re()]), "detail"), true, "a later unapproved reentry is held");
});
caseEnd();
