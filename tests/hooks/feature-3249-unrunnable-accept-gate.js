#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, accept-sentinel, reentry, accept-gate, run-tests, unrunnable, sentinel, in-process, scope:issue-specific, pwsh-not-required, dup-group-keep:time-hard-limit
// #3262 (was #3249 S4-4): WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED carries
// `step=run_tests kind=run-tests-unrunnable[ over-limit] <text>`; the user's approval is the permissions.ask
// prompt on the echo itself. The handler runs acceptGate (step run_tests, kind run-tests-unrunnable) inside
// its builder: a pass records the explanation in unrunnable_accept_reason; a free-text or retired
// answer=<seq> reason is refused with the accept reason form; a held run_tests needs the over-limit marker
// and leaves one over-limit mark. A refusal leaves the state unchanged.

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
const A = require("../lib/accept-sentinel-fixture");
const HANDLER = "hooks/workflow-mark/run-tests-accept-handler.js";
const NAME = "WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED";
const ACC = "run-tests-unrunnable";
const TEXT = "pwsh cannot be installed on this host";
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
const line = (step, kind, o) => A.sentinelLine(NAME, step, kind, Object.assign({ text: TEXT }, o || {}));
const status = (sid) => (F.read(sid).steps.run_tests || {}).status;
const reasonOf = (sid) => (F.read(sid).steps.run_tests || {}).unrunnable_accept_reason;
const marks = (sid) => A.overLimitMarks(sid, "run_tests");
const unchanged = (sid, before, label) => assert.deepStrictEqual(F.raw(sid).events, before, `${label}: state unchanged`);

caseBegin("accept-reason-completes-run-tests", "hooks/workflow-mark/run-tests-accept-handler.js");
test("step=run_tests kind=run-tests-unrunnable completes run_tests; the explanation is recorded; no over-limit mark", () => {
  const sid = session("ok");
  const r = handle(sid, line("run_tests", ACC));
  assert.strictEqual(r.handled, true);
  assert.strictEqual(r.unapplied, "", r.unapplied);
  assert.strictEqual(status(sid), "complete", r.info);
  assert.ok(String(reasonOf(sid) || "").includes(TEXT), `unrunnable_accept_reason carries the explanation: ${reasonOf(sid)}`);
  assert.deepStrictEqual(marks(sid), [], "a step that is not held leaves no over-limit mark");
});
caseEnd();

caseBegin("free-text-reason-refused", "hooks/workflow-mark/run-tests-accept-handler.js");
test("free text and the retired answer=<seq> form are refused with the accept reason form; state unchanged", () => {
  for (const reason of ["pwsh is not installed on this host", "answer=12", "step=run_tests ab", "kind=run-tests-unrunnable no step"]) {
    const sid = session("free");
    const before = F.raw(sid).events;
    const r = handle(sid, `echo "<<${NAME}: ${reason}>>"`);
    assert.strictEqual(r.handled, true, reason);
    assert.match(r.unapplied, /step=run_tests kind=run-tests-unrunnable/, `${reason}: names the accept reason form: ${r.unapplied}`);
    assert.doesNotMatch(r.unapplied, /accept-approval-dialog/, `${reason}: the retired dialog CLI is not named`);
    unchanged(sid, before, reason);
  }
});
caseEnd();

caseBegin("gate-refusals-leave-state", "hooks/workflow-mark/run-tests-accept-handler.js");
test("a gate refusal (wrong kind, wrong step, over-limit while not held, short text) leaves the state unchanged", () => {
  const ROWS = [
    ["wrong accept kind", line("run_tests", "run-tests-baseline-unobserved")],
    ["wrong step", line("review_tests", ACC)],
    ["over-limit while not held", line("run_tests", ACC, { overLimit: true })],
    ["explanation too short", line("run_tests", ACC, { text: "ab" })],
  ];
  for (const [label, cmd] of ROWS) {
    const sid = session(label.replace(/[^a-z]/gi, "-"));
    const before = F.raw(sid).events;
    const r = handle(sid, cmd);
    assert.strictEqual(r.handled, true, label);
    assert.ok(r.unapplied.length > 0, `${label}: refused`);
    unchanged(sid, before, label);
    assert.strictEqual(status(sid), "pending", label);
  }
});
caseEnd();

caseBegin("held-run-tests-needs-over-limit-marker", "hooks/workflow-mark/run-tests-accept-handler.js");
test("a reentry-held run_tests refuses a reason without over-limit and takes one with it as one over-limit use", () => {
  const sid = session("held", [RE(), RE(), RE()]);
  const before = F.raw(sid).events;
  const r0 = handle(sid, line("run_tests", ACC));
  assert.ok(r0.unapplied.length > 0, "no over-limit marker on a held step is refused");
  assert.match(r0.unapplied, /over-limit/, `names the over-limit marker: ${r0.unapplied}`);
  unchanged(sid, before, "plain held");
  const r1 = handle(sid, line("run_tests", ACC, { overLimit: true }));
  assert.strictEqual(r1.unapplied, "", r1.unapplied);
  assert.strictEqual(status(sid), "complete");
  const m = marks(sid);
  assert.strictEqual(m.length, 1, JSON.stringify(m));
  assert.strictEqual(m[0].accept, ACC, "the mark names the accept kind");
  const last = A.eventsOf(sid).slice(-1)[0];
  assert.strictEqual(last.over_limit, true, `the mark sits on the batch's last event: ${JSON.stringify(last)}`);
});
test("#3267: the mark is the anchor; held again after 3 more reentries, a second over-limit accept passes", () => {
  const sid = session("held2", [RE(), RE(), RE()]);
  assert.strictEqual(handle(sid, line("run_tests", ACC, { overLimit: true })).unapplied, "", "first over-limit accept");
  assert.strictEqual(F.need("hooks/workflow-state/reentry", "isReentryHeld")(A.eventsOf(sid), "run_tests"), false,
    "the over-limit mark releases the hold (anchor)");
  A.appendRaw(sid, [RE(), RE(), RE(), { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed",
    origin: "run-tests-hook" }, ann("run_outcome", "unrunnable"), ann("unrunnable_count", 2)]);
  const r = handle(sid, line("run_tests", ACC, { overLimit: true }));
  assert.strictEqual(r.unapplied, "", `the second over-limit accept passes: ${r.unapplied}`);
  assert.strictEqual(status(sid), "complete");
  assert.strictEqual(marks(sid).length, 2, JSON.stringify(marks(sid)));
});
caseEnd();
