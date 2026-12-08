#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, accept-answer, reentry, accept-gate, run-tests, unrunnable, sentinel, in-process, scope:issue-specific, pwsh-not-required, dup-group-keep:time-hard-limit
// #3249 S4-4: WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED names a human accept-dialog answer as
// `answer=<seq>`. The handler runs acceptGate (step run_tests, accept run-tests-unrunnable) inside its
// builder: a pass writes the display as unrunnable_accept_reason plus one accept_answer_used; a free
// text reason is refused with a pointer to bin/accept-approval-dialog; a held run_tests needs an
// over-limit answer. A refusal leaves the state unchanged.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3249u-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "transcripts");
after(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  restore();
});

const F = require("./feature-2852-reset-allowance/fixture");
const A = require("../lib/accept-answer-fixture");
const HANDLER = "hooks/workflow-mark/run-tests-accept-handler.js";
const NAME = "WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED";
const ACC = "run-tests-unrunnable";
const RE = () => ({ kind: "step_reentry", step: "run_tests", cause: "reset", trigger_id: "reset:f3249u", provenance: "declared", origin: "fixture-3249" });
const ann = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value, provenance: "observed", origin: "run-tests-hook" });

let n = 0;
// session(tag, extra) — run_tests pending on contract-unrunnable (FAIL=0, UNRUNNABLE=2).
function session(tag, extra) {
  const sid = `f3249u-${tag}-${++n}`;
  F.seed(sid, [...F.completeRange("workflow_init", "run_tests"), ...(extra || []),
    { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" },
    ann("run_outcome", "unrunnable"), ann("unrunnable_count", 2), ann("unrunnable_runtimes", "pwsh")]);
  return sid;
}
function handle(sid, cmd) {
  const out = { info: [], unapplied: [] };
  out.handled = F.need(HANDLER, "handle")({ cmd, sessionId: sid, repoCwd: SCRATCH, toolCwd: SCRATCH,
    pushMessage: (m) => out.info.push(String(m)), pushUnapplied: (m) => out.unapplied.push(String(m)),
    signalFatal: (m) => out.unapplied.push(String(m)) });
  return { handled: out.handled, info: out.info.join("\n"), unapplied: out.unapplied.join("\n") };
}
const status = (sid) => (F.read(sid).steps.run_tests || {}).status;
const reasonOf = (sid) => (F.read(sid).steps.run_tests || {}).unrunnable_accept_reason;
const used = (sid) => A.ofKind(sid, "accept_answer_used");
const unchanged = (sid, before, label) => assert.deepStrictEqual(F.raw(sid).events, before, `${label}: state unchanged`);

caseBegin("answer-seq-completes-with-display", "hooks/workflow-mark/run-tests-accept-handler.js");
test("answer=<seq> of a matching accept_answer completes run_tests; reason is the display; one used event", () => {
  const sid = session("ok");
  const seq = A.seedAnswer(sid, { step: "run_tests", accept: ACC });
  const q = A.ofKind(sid, "accept_answer")[0].question;
  const r = handle(sid, A.sentinelLine(NAME, seq));
  assert.strictEqual(r.handled, true);
  assert.strictEqual(r.unapplied, "", r.unapplied);
  assert.strictEqual(status(sid), "complete", r.info);
  assert.strictEqual(reasonOf(sid), A.display(seq, q), "unrunnable_accept_reason is the display text");
  const u = used(sid);
  assert.strictEqual(u.length, 1, JSON.stringify(u));
  assert.deepStrictEqual([u[0].answer_seq, u[0].step, u[0].accept, u[0].over_limit], [seq, "run_tests", ACC, false]);
});
caseEnd();

caseBegin("free-text-reason-refused", "hooks/workflow-mark/run-tests-accept-handler.js");
test("the old free-text reason is refused, points at bin/accept-approval-dialog and leaves the state unchanged", () => {
  for (const reason of ["pwsh is not installed on this host", "answer=abc", "answer=", "answer=12 extra"]) {
    const sid = session("free");
    A.seedAnswer(sid, { step: "run_tests", accept: ACC });
    const before = F.raw(sid).events;
    const r = handle(sid, `echo "<<${NAME}: ${reason}>>"`);
    assert.strictEqual(r.handled, true, reason);
    assert.match(r.unapplied, /accept-approval-dialog/, `${reason}: points at the dialog CLI: ${r.unapplied}`);
    assert.match(r.unapplied, /answer=/, `${reason}: names the answer=<seq> form`);
    unchanged(sid, before, reason);
  }
});
caseEnd();

caseBegin("gate-refusals-leave-state", "hooks/workflow-mark/run-tests-accept-handler.js");
test("a gate refusal (wrong accept, consumed answer, unknown seq) leaves the state unchanged", () => {
  const ROWS = [
    ["wrong accept kind", (sid) => A.seedAnswer(sid, { step: "run_tests", accept: "run-tests-baseline-unobserved" })],
    ["wrong step", (sid) => A.seedAnswer(sid, { step: "review_tests", accept: ACC })],
    ["consumed", (sid) => {
      const s = A.seedAnswer(sid, { step: "run_tests", accept: ACC });
      A.appendRaw(sid, [A.usedEvent(s, { step: "run_tests", accept: ACC })]);
      return s;
    }],
    ["no such seq", () => 999],
  ];
  for (const [label, seed] of ROWS) {
    const sid = session(label.replace(/[^a-z]/gi, "-"));
    const seq = seed(sid);
    const before = F.raw(sid).events;
    const r = handle(sid, A.sentinelLine(NAME, seq));
    assert.strictEqual(r.handled, true, label);
    assert.ok(r.unapplied.length > 0, `${label}: refused`);
    unchanged(sid, before, label);
    assert.strictEqual(status(sid), "pending", label);
  }
});
caseEnd();

caseBegin("held-run-tests-needs-over-limit-answer", "hooks/workflow-mark/run-tests-accept-handler.js");
test("a reentry-held run_tests refuses an o=0 answer and takes an o=1 answer as one over-limit use", () => {
  const sid = session("held", [RE(), RE(), RE()]);
  const plain = A.seedAnswer(sid, { step: "run_tests", accept: ACC, overLimit: false });
  const before = F.raw(sid).events;
  const r0 = handle(sid, A.sentinelLine(NAME, plain));
  assert.ok(r0.unapplied.length > 0, "o=0 on a held step is refused");
  unchanged(sid, before, "o=0 held");
  const over = A.seedAnswer(sid, { step: "run_tests", accept: ACC, overLimit: true });
  const r1 = handle(sid, A.sentinelLine(NAME, over));
  assert.strictEqual(r1.unapplied, "", r1.unapplied);
  assert.strictEqual(status(sid), "complete");
  const u = used(sid);
  assert.strictEqual(u.length, 1, JSON.stringify(u));
  assert.strictEqual(u[0].over_limit, true, "an over-limit use");
});
caseEnd();
