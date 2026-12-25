#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry, hooks/workflow-state/state-io/events.js, hooks/workflow-mark/reset-handler.js, hooks/workflow-state/record-step-verdict.js, hooks/workflow-state/state-io/review-tests.js, hooks/workflow-state/delivery-settle.js, hooks/workflow-mark/delivery-boundary-reset.js, hooks/workflow-run-tests/record-run.js
// Tags: TL2, step-reentry, workflow-state, event-stream, scope:issue-specific, pwsh-not-required, issue-3038
// #3143 S1-S4: the three new event kinds validate; every path that takes a reentering step back to
// pending (#3038: complete, or pending with a current-window review row) writes exactly one
// step_reentry in the same batch (trigger ids per S3), never twice for one trigger and never for any other step; the excluded origins (workflow-init,
// cycle boundary, session-inherit) do not throw; any other unrecorded complete -> pending throws
// reentry-unrecorded; the reentry count spans the whole stream (#3249), only the review round range
// restarts at a cycle boundary, and a re-emitted workflow_init complete records reset reentries.
// TL3 gap: post-push-workflow-reset.js (a script, not a module) is covered only by the backstop.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3143-reentry/fixture");
const { F } = X;
const E = X.env("f3143r");
after(() => { E.cleanup(); restore(); });

const io = () => F.mod("hooks/workflow-state/state-io");
const ev = (o) => Object.assign({ provenance: "declared", origin: "fixture-3143" }, o);
const pendingSeq = (sid, step) => X.lastSeq(sid, (e) => e.kind === "step_status" && e.step === step && e.status === "pending");
// newReentries(sid, before) — the step_reentry events appended after `before` events.
const newReentries = (sid, before) => X.events(sid).slice(before).filter((e) => e.kind === "step_reentry");

caseBegin("event-schema", "hooks/workflow-state/state-io/events.js");
test("step_reentry / reentry_approval / reentry_ask validate, malformed ones throw", () => {
  const { validateEvent, EVENT_KINDS } = io();
  for (const k of ["step_reentry", "reentry_approval", "reentry_ask"]) assert.ok(EVENT_KINDS.includes(k), `EVENT_KINDS lacks ${k}`);
  const ok = [
    ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "reset:4" }),
    ev({ kind: "step_reentry", step: "outline", cause: "audit-block", trigger_id: "audit:run-0001" }),
    ev({ kind: "step_reentry", step: "review_tests", cause: "stale-test-review", trigger_id: "review_tests-complete:9" }),
    ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "reset:4", approved_by: "reset-gate", ask_seq: 3 }),
    ev({ kind: "reentry_approval", step: "docs", reason: "user said retry", answer_seq: 7 }),
    ev({ kind: "reentry_ask", target: "write_code", steps: ["write_code", "run_tests"], tool_use_id: "toolu_1" }),
  ];
  for (const e of ok) assert.doesNotThrow(() => validateEvent(e), JSON.stringify(e));
  const bad = [
    ev({ kind: "step_reentry", step: "docs", cause: "other", trigger_id: "reset:4" }),
    ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "" }),
    ev({ kind: "step_reentry", step: "nope", cause: "reset", trigger_id: "reset:4" }),
    ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "reset:4", approved_by: "reset-gate" }),
    ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "reset:4", approved_by: "user", ask_seq: 3 }),
    { kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "reset:4", origin: "fixture-3143" },
    ev({ kind: "reentry_approval", step: "docs", reason: "a>", answer_seq: 7 }),
    ev({ kind: "reentry_approval", step: "docs", reason: " ab ", answer_seq: 7 }),
    ev({ kind: "reentry_approval", step: "docs", reason: "user said retry" }),
    ev({ kind: "reentry_approval", step: "docs", reason: "user said retry", answer_seq: "7" }),
    ev({ kind: "reentry_ask", target: "write_code", steps: [], tool_use_id: "toolu_1" }),
    ev({ kind: "reentry_ask", target: "write_code", steps: ["bogus"], tool_use_id: "toolu_1" }),
    ev({ kind: "reentry_ask", target: "write_code", steps: ["write_code"], tool_use_id: "" }),
  ];
  for (const e of bad) assert.throws(() => validateEvent(e), undefined, `accepted: ${JSON.stringify(e)}`);
});
caseEnd();

caseBegin("path-reset-handler", "hooks/workflow-mark/reset-handler.js");
test("RESET_FROM writes one reset:<seq> reentry per step that was complete, none for pending steps without a current-window row", () => {
  const sid = X.session("reset", "review_security", []);
  const before = X.events(sid).length;
  const r = X.resetHandler(E, sid, "write_code", "toolu_reset_path");
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  const resetSeq = X.lastSeq(sid, (e) => e.kind === "reset");
  const got = newReentries(sid, before);
  assert.deepStrictEqual(got.map((e) => e.step).sort(), ["run_tests", "write_code"], JSON.stringify(got));
  for (const e of got) {
    assert.strictEqual(e.cause, "reset");
    assert.strictEqual(e.trigger_id, `reset:${resetSeq}`);
    assert.ok(!("approved_by" in e), "no approval below the limit");
  }
});
test("RESET_FROM also writes a reset:<seq> reentry for a pending step with a review row in its current window (#3038)", () => {
  const sid = X.session("reset-row", "review_security", []);
  X.reviewRow(sid, "security-code", 0);
  const before = X.events(sid).length;
  const r = X.resetHandler(E, sid, "write_code", "toolu_reset_row");
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  const got = newReentries(sid, before);
  assert.deepStrictEqual(got.map((e) => e.step).sort(), ["review_security", "run_tests", "write_code"], JSON.stringify(got));
});
caseEnd();

caseBegin("path-step-verdict", "hooks/workflow-state/record-step-verdict.js");
test("a mark-step pending of a complete step writes one verdict:<seq> reentry; a pending step none", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const sid = X.session("verdict", "review_docs", []);
  let before = X.events(sid).length;
  const res = recordStepVerdict(sid, "docs", "pending", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.deepStrictEqual([got[0].step, got[0].cause, got[0].trigger_id], ["docs", "reset", `verdict:${pendingSeq(sid, "docs")}`]);
  before = X.events(sid).length;
  recordStepVerdict(sid, "push_branch", "pending", { gate: "sentinel" });
  assert.deepStrictEqual(newReentries(sid, before), [], "push_branch was never complete and has no review row");
});
test("a mark-step pending of a pending step with a current-window review row writes one verdict:<seq> reentry (#3038)", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const sid = X.session("verdict-row", "review_security", []);
  X.reviewRow(sid, "security-code", 0);
  const before = X.events(sid).length;
  const res = recordStepVerdict(sid, "review_security", "pending", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.deepStrictEqual([got[0].step, got[0].cause, got[0].trigger_id], ["review_security", "reset", `verdict:${pendingSeq(sid, "review_security")}`]);
});
test("re-emitting workflow_init complete records a reentry for a pending downstream step with a current-window row (#3038)", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const sid = X.session("initrow", "review_security", []);
  X.reviewRow(sid, "security-code", 0);
  const before = X.events(sid).length;
  const res = recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  const mine = newReentries(sid, before).filter((e) => e.step === "review_security");
  assert.strictEqual(mine.length, 1, JSON.stringify(newReentries(sid, before)));
  assert.match(mine[0].trigger_id, /^workflow-init:\d+$/);
});
test("re-emitting workflow_init complete records a reset reentry per complete downstream step and never restarts the count", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const countReentries = X.reentry("countReentries");
  const sid = X.session("initre", "review_docs", ["docs", "docs"]);
  const before = X.events(sid).length;
  const res = recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  const got = newReentries(sid, before);
  assert.ok(got.some((e) => e.step === "docs" && e.cause === "reset"), `docs reset reentry missing: ${JSON.stringify(got)}`);
  assert.strictEqual(countReentries(X.events(sid), "docs"), 3, "the init re-emit counts and does not reopen the window");
  const mine = got.filter((e) => e.step === "docs");
  assert.strictEqual(mine.length, 1, `exactly one reentry for docs: ${JSON.stringify(got)}`);
  assert.match(mine[0].trigger_id, /^workflow-init:\d+$/, "trigger id carries the init prefix");
});
test("a workflow_init complete after a finished cycle closes it and records no reentry (cycleClosed)", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const sid = X.session("initcl", "final_report", []);
  const before = X.events(sid).length;
  const res = recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  assert.ok(X.events(sid).slice(before).some((e) => e.kind === "cycle_boundary"), "the finished cycle was closed");
  assert.deepStrictEqual(newReentries(sid, before), [], "a new cycle's reset is not a reentry");
});
caseEnd();

caseBegin("path-stale-test-review", "hooks/workflow-state/state-io/review-tests.js");
// #2929 Step 13: a stale write_code scope records review_delta_due instead of reopening review_tests;
// only an unavailable scope still reopens and writes the stale-test-review reentry.
const deltaDue = (sid, before) => X.events(sid).slice(before).filter((e) => e.step === "review_tests" && (e.kind === "review_delta_due" || e.key === "review_delta_due"));
test("write_code scope drift records review_delta_due and writes no step_reentry (#2929)", () => {
  const { recordWriteCodeCompletionScope } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const sid = X.session("stale", "run_tests", []);
  const before = X.events(sid).length;
  const r = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, () => "write-code-stale");
  assert.notStrictEqual(r.reopened, true, JSON.stringify(r));
  assert.deepStrictEqual(newReentries(sid, before), [], "a stale scope is no reentry");
  assert.strictEqual(X.statusOf(sid, "review_tests"), "complete");
  assert.strictEqual(deltaDue(sid, before).length, 1, JSON.stringify(X.events(sid).slice(before)));
});
test("an unavailable write_code scope still reopens review_tests with one review_tests-complete:<seq> reentry", () => {
  const { recordWriteCodeCompletionScope } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const sid = X.session("unavail", "run_tests", []);
  const rtSeq = X.lastSeq(sid, (e) => e.kind === "step_status" && e.step === "review_tests" && e.status === "complete");
  const before = X.events(sid).length;
  const r = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, () => "write-code-unavailable");
  assert.strictEqual(r.reopened, true, JSON.stringify(r));
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.deepStrictEqual([got[0].step, got[0].cause, got[0].trigger_id], ["review_tests", "stale-test-review", `review_tests-complete:${rtSeq}`]);
  assert.strictEqual(deltaDue(sid, before).length, 0);
});
caseEnd();

caseBegin("stale-test-review-reopen-idempotent", "hooks/workflow-state/state-io/review-tests.js");
test("two stale write_code completions never reopen review_tests and add no step_reentry (#2929)", () => {
  const { recordWriteCodeCompletionScope } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const sid = X.session("stale2", "run_tests", []);
  const stale = () => "write-code-stale";
  const first = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, stale);
  assert.notStrictEqual(first.reopened, true, JSON.stringify(first));
  const second = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, stale);
  assert.notStrictEqual(second.reopened, true, JSON.stringify(second));
  assert.strictEqual(X.statusOf(sid, "review_tests"), "complete");
  assert.deepStrictEqual(X.reentries(sid, "review_tests"), []);
});
test("a second unavailable write_code completion does not reopen again and adds no step_reentry", () => {
  const { recordWriteCodeCompletionScope } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const sid = X.session("unavail2", "run_tests", []);
  const rtSeq = X.lastSeq(sid, (e) => e.kind === "step_status" && e.step === "review_tests" && e.status === "complete");
  const unavailable = () => "write-code-unavailable";
  const first = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, unavailable);
  assert.strictEqual(first.reopened, true, JSON.stringify(first));
  const second = recordWriteCodeCompletionScope(sid, { ok: true, files: {} }, unavailable);
  assert.strictEqual(second.reopened, false, JSON.stringify(second));
  assert.strictEqual(X.statusOf(sid, "review_tests"), "pending");
  const got = X.reentries(sid, "review_tests");
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.strictEqual(got[0].trigger_id, `review_tests-complete:${rtSeq}`);
});
caseEnd();

caseBegin("reentry-cause-vocabulary", "hooks/workflow-state/reentry");
test("REENTRY_CAUSES is exactly reset, stale-test-review, audit-block", () => {
  const { REENTRY_CAUSES } = F.mod("hooks/workflow-state/reentry/constants.js");
  assert.deepStrictEqual([...REENTRY_CAUSES], ["reset", "stale-test-review", "audit-block"]);
});
caseEnd();

caseBegin("reentry-cause-validation", "hooks/workflow-state/state-io/events.js");
test("validateEvent accepts each REENTRY_CAUSES value and rejects any other cause", () => {
  const { validateEvent } = io();
  const base = { kind: "step_reentry", step: "docs", trigger_id: "reset:4" };
  const rows = [
    { name: "reset", cause: "reset", ok: true },
    { name: "stale-test-review", cause: "stale-test-review", ok: true },
    { name: "audit-block", cause: "audit-block", ok: true },
    { name: "unknown value", cause: "other", ok: false },
    { name: "empty string", cause: "", ok: false },
    { name: "case mismatch", cause: "Reset", ok: false },
    { name: "missing cause", cause: undefined, ok: false },
  ];
  for (const r of rows) {
    const e = ev(Object.assign({}, base, r.cause === undefined ? {} : { cause: r.cause }));
    if (r.ok) assert.doesNotThrow(() => validateEvent(e), r.name);
    else assert.throws(() => validateEvent(e), undefined, `accepted (${r.name}): ${JSON.stringify(e)}`);
  }
});
caseEnd();

caseBegin("path-delivery", "hooks/workflow-mark/delivery-boundary-reset.js");
test("a delivery reset of a complete user_verification writes one delivery:<seq> reentry", () => {
  const { resetUserVerificationForDelivery } = F.mod("hooks/workflow-mark/delivery-boundary-reset.js");
  const sid = X.session("deliv", "merge_to_main", []);
  const before = X.events(sid).length;
  const msg = resetUserVerificationForDelivery(sid, "gh-pr-merge");
  assert.doesNotMatch(msg, /FAILED/, msg);
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.deepStrictEqual([got[0].step, got[0].cause, got[0].trigger_id], ["user_verification", "reset", `delivery:${pendingSeq(sid, "user_verification")}`]);
});
test("settleMergeToMain writes one delivery reentry when user_verification was complete, none otherwise", () => {
  const { settleMergeToMain } = F.mod("hooks/workflow-state/delivery-settle.js");
  const sid = X.session("settle", "merge_to_main", []);
  let before = X.events(sid).length;
  settleMergeToMain(sid, { kind: "post-merge" });
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.strictEqual(got[0].trigger_id, `delivery:${pendingSeq(sid, "user_verification")}`);
  const fresh = X.session("settle-p", "push_branch", []);
  before = X.events(fresh).length;
  settleMergeToMain(fresh, { kind: "post-merge" });
  assert.deepStrictEqual(newReentries(fresh, before), [], "user_verification was not complete");
});
caseEnd();

caseBegin("path-run-tests-record", "hooks/workflow-run-tests/record-run.js");
test("a failed run of a complete run_tests writes one run-tests-record:<seq> reentry with that origin", () => {
  const { recordRun } = F.mod("hooks/workflow-run-tests/record-run.js");
  const sid = X.session("run", "review_security", []);
  const before = X.events(sid).length;
  recordRun({ sessionId: sid, exitCode: 1, triggerCommand: "bash tests/run-all.sh", outcomeInput: {}, hasProvenance: true });
  const seq = pendingSeq(sid, "run_tests");
  const pend = X.events(sid).find((e) => e.seq === seq);
  assert.strictEqual(pend.origin, "run-tests-record", JSON.stringify(pend));
  const got = newReentries(sid, before);
  assert.strictEqual(got.length, 1, JSON.stringify(got));
  assert.deepStrictEqual([got[0].step, got[0].cause, got[0].trigger_id], ["run_tests", "reset", `run-tests-record:${seq}`]);
});
caseEnd();

caseBegin("dedup-by-trigger", "hooks/workflow-state/reentry");
test("the same trigger_id is recorded once (recordStepReentry and reentryEventFor)", () => {
  const recordStepReentry = X.reentry("recordStepReentry");
  const reentryEventFor = X.reentry("reentryEventFor");
  const sid = X.session("dedup", "outline", []);
  const o = { cause: "audit-block", triggerId: "audit:run-0001", origin: "next-step-gate" };
  recordStepReentry(sid, "outline", o);
  recordStepReentry(sid, "outline", o);
  assert.strictEqual(X.reentries(sid, "outline").length, 1);
  const events = X.events(sid);
  assert.strictEqual(reentryEventFor(F.read(sid), events, "outline", o), null, "duplicate trigger must yield null");
  recordStepReentry(sid, "outline", Object.assign({}, o, { triggerId: "audit:run-0002" }));
  assert.strictEqual(X.reentries(sid, "outline").length, 2);
});
caseEnd();

caseBegin("backstop", "hooks/workflow-state/state-io/events.js");
test("an unrecorded complete -> pending throws reentry-unrecorded and writes nothing", () => {
  const sid = X.session("bs", "review_docs", []);
  const before = X.events(sid).length;
  assert.throws(() => io().markStep(sid, "docs", "pending"), /reentry-unrecorded: docs/);
  const delivery = ev({ kind: "step_status", step: "docs", status: "pending", origin: "workflow-mark-delivery" });
  assert.throws(() => io().appendEvents(sid, [delivery]), /reentry-unrecorded: docs \(workflow-mark-delivery\)/);
  const run = ev({ kind: "step_status", step: "run_tests", status: "pending", origin: "run-tests-record" });
  assert.throws(() => io().appendEvents(sid, [run]), /reentry-unrecorded: run_tests/);
  assert.strictEqual(X.events(sid).length, before, "nothing written");
});
test("control: the same transition with its step_reentry in the batch is accepted", () => {
  const sid = X.session("bs-ok", "review_docs", []);
  io().appendEvents(sid, [ev({ kind: "step_status", step: "docs", status: "pending" }), ev({ kind: "step_reentry", step: "docs", cause: "reset", trigger_id: "fixture:1" })]);
  assert.strictEqual(X.statusOf(sid, "docs"), "pending");
});
test("the excluded origins (workflow-init, cycle-boundary, session-inherit) do not throw", () => {
  const { INHERIT_ORIGIN } = F.mod("hooks/workflow-state/inheritance/apply.js");
  for (const origin of ["workflow-init-downstream-reset", "cycle-boundary", INHERIT_ORIGIN]) {
    const sid = X.session("excl", "review_docs", []);
    const batch = [ev({ kind: "step_annotations_cleared", step: "docs", origin }), ev({ kind: "step_status", step: "docs", status: "pending", origin })];
    assert.doesNotThrow(() => io().appendEvents(sid, batch, { origin }), origin);
    assert.strictEqual(X.statusOf(sid, "docs"), "pending", origin);
    assert.deepStrictEqual(X.reentries(sid), [], `${origin} writes no reentry`);
  }
});
caseEnd();

// #3249 S1: the reentry count spans the whole stream (no clear and no boundary restarts it); only the
// review round range restarts, at the last cycle_boundary (roundWindow, no step argument).
caseBegin("reentry-count-spans-stream", "hooks/workflow-state/reentry");
test("no clear (reset, workflow-init, session-inherit) and no cycle boundary restarts the count; roundWindow opens at the last boundary only", () => {
  const roundWindow = X.reentry("roundWindow");
  const countReentries = X.reentry("countReentries");
  const sid = X.session("win", "review_security", ["write_code", "write_code"]);
  const createdAt = F.raw(sid).created_at;
  assert.strictEqual(countReentries(X.events(sid), "write_code"), 2);
  assert.deepStrictEqual(roundWindow(X.events(sid), createdAt), { openSeq: 0, openAt: createdAt }, "no boundary yet: the stream head");
  F.append(sid, [ev({ kind: "step_annotations_cleared", step: "write_code", origin: "reset-sentinel" })]);
  F.append(sid, [ev({ kind: "step_annotations_cleared", step: "write_code", origin: "workflow-init-downstream-reset" })]);
  const { INHERIT_ORIGIN } = F.mod("hooks/workflow-state/inheritance/apply.js");
  F.append(sid, [ev({ kind: "step_annotations_cleared", step: "write_code", origin: INHERIT_ORIGIN })]);
  assert.strictEqual(countReentries(X.events(sid), "write_code"), 2, "a session-inherit clear keeps the count");
  assert.strictEqual(roundWindow(X.events(sid), createdAt).openSeq, 0, "a session-inherit clear does not open the round range");
  F.append(sid, [X.reentryEv("run_tests", "reset", "reset:w1"), F.cycleBoundary(1)]);
  const cb = X.events(sid).filter((e) => e.kind === "cycle_boundary").pop();
  assert.deepStrictEqual(roundWindow(X.events(sid), createdAt), { openSeq: cb.seq, openAt: cb.at }, "the round range opens at the boundary");
  assert.strictEqual(countReentries(X.events(sid), "run_tests"), 3, "a cycle boundary keeps the count");
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), true, "and the hold");
  const W = F.mod("hooks/workflow-state/reentry/window.js");
  assert.strictEqual(W.reentryWindow, undefined, "reentryWindow is replaced by roundWindow");
  assert.strictEqual(W.opensWindow, undefined, "opensWindow is gone");
});
caseEnd();
