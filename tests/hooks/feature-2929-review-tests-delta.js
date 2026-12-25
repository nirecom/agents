#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/state-io/review-tests-delta.js
// Tags: TL2, review-baseline, review-delta-due, extra-delta, dropped-pending, issue-2929, scope:issue-specific, pwsh-not-required
// #2929 Step 13/14: review_tests stays complete across a review delta. confirmDeltaReview lands a passing
// review's fields as annotations only (no step_status) when review_delta_due is set on a complete step;
// deltaAccept settles the review debt of a complete review_tests (extra-delta residual, pending Dropped)
// with annotations and a review_residual_accept event, again without a step_status event.
// TL3 gap: the /review-tests handler and the WARNINGS_ACCEPTED clearBranch that call these; the module is
// driven directly with a seeded state, rows and Dropped record.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-rtdelta-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const F = require("./feature-2852-reset-allowance/fixture");
const D = F.mod("hooks/workflow-state/state-io/review-tests-delta.js");
const ROUNDS = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const REC = F.mod("bin/lib/review-baseline/records.js");

let n = 0;
const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
// session(tag, current) — every step before `current` complete (default: review_tests complete).
function session(tag, current) {
  const sid = `f2929-rtd-${tag}-${process.pid}-${++n}`;
  F.seed(sid, F.history(current || "review_security"));
  tick();
  return sid;
}
const due = (sid) => F.append(sid, D.deltaDueEvents("write-code-stale", "fixture-2929"));
const row = (exit, scope, round) => ({ schema_version: 3, format: "test-review", reentry: 0, reentry_cause: "", round, scope,
  fingerprint: "c".repeat(40), verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", exit, source: "codex", at: new Date().toISOString() });
function writeRows(sid, list) {
  const file = ROUNDS.files(sid, "test-review", { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
const rtEvents = (sid) => F.raw(sid).events.filter((e) => e.step === "review_tests");
const statusCount = (sid) => rtEvents(sid).filter((e) => e.kind === "step_status").length;
const ann = (key, value, provenance, origin) => ({ kind: "step_annotation", step: "review_tests", key, value, provenance, origin });
const accept = (sid, extra) => D.deltaAccept(sid, F.read(sid), Object.assign({ reason: "fixture accept", ann, events: F.raw(sid).events }, extra));

const FILES = { "tests/x.sh": "b".repeat(40) };
// Rows written with the loop's --cap (Step 19-2): SPENT leaves no round, OPEN leaves one.
const capped = (exit, scope, round, cap) => Object.assign(row(exit, scope, round), { cap });
const SPENT = () => [capped(1, "full", 1, 2), capped(1, "delta", 2, 2)];
const OPEN = () => [capped(1, "full", 1, 3)];
const drop = (sid, extra) => REC.writeDropped(sid, "test-review", Object.assign({ paths: ["tests/big.sh"], round: 1, scope: "delta" }, extra));
const droppedState = (sid) => REC.readDropped(sid, "test-review").state;

caseBegin("delta-due-event-shape", "hooks/workflow-state/state-io/review-tests-delta.js");
test("deltaDueEvents is one observed review_delta_due annotation carrying the reason", () => {
  assert.deepStrictEqual(D.DELTA_DUE_REASONS, ["write-code-stale", "write-code-missing"]);
  assert.deepStrictEqual(D.deltaDueEvents("write-code-missing", "o"), [{ kind: "step_annotation", step: "review_tests",
    key: "review_delta_due", value: { reason: "write-code-missing" }, provenance: "observed", origin: "o" }]);
});
caseEnd();

caseBegin("confirm-delta-review-annotations-only", "hooks/workflow-state/state-io/review-tests-delta.js");
test("confirmDeltaReview on a complete step with a delta due writes the fields and clears due, without step_status", () => {
  const sid = session("cf");
  due(sid);
  assert.ok(F.read(sid).steps.review_tests.review_delta_due, "precondition: due is set");
  const before = statusCount(sid);
  const m = { v: 3, head: null, files: { "tests/x.sh": "a".repeat(40) }, detail: "none" };
  assert.strictEqual(D.confirmDeltaReview(sid, { review_scope_manifest: m }), true);
  assert.strictEqual(statusCount(sid), before, "no step_status event is added");
  const added = rtEvents(sid).filter((e) => e.origin === "review-tests-delta");
  assert.deepStrictEqual(added.map((e) => [e.kind, e.key]).sort(), [["step_annotation", "review_delta_due"], ["step_annotation", "review_scope_manifest"]]);
  const rt = F.read(sid).steps.review_tests;
  assert.strictEqual(rt.status, "complete");
  assert.ok(!rt.review_delta_due, "the due mark is cleared");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(rt.review_scope_manifest)), m, "the view is frozen; compare its data");
  const count = F.raw(sid).events.length;
  assert.strictEqual(D.confirmDeltaReview(sid, { review_scope_manifest: m }), false, "nothing due any more");
  assert.strictEqual(F.raw(sid).events.length, count, "a refused confirm appends nothing");
});
caseEnd();

caseBegin("confirm-delta-review-refuses-incomplete", "hooks/workflow-state/state-io/review-tests-delta.js");
test("confirmDeltaReview leaves a review_tests that is not complete to the caller's markStep", () => {
  const sid = session("inc", "review_tests");
  due(sid);
  const count = F.raw(sid).events.length;
  assert.strictEqual(D.confirmDeltaReview(sid, { review_scope_manifest: null }), false);
  assert.strictEqual(F.raw(sid).events.length, count, "no event appended");
});
caseEnd();

caseBegin("delta-accept-extra-delta-residual", "hooks/workflow-state/state-io/review-tests-delta.js");
test("deltaAccept settles an extra-delta residual with annotations and review_residual_accept, no step_status", () => {
  const sid = session("xd");
  writeRows(sid, [row(0, "full", 1), row(2, "extra-delta", 2)]);
  const files = { "tests/x.sh": "b".repeat(40) };
  const r = accept(sid, { files });
  assert.ok(r, "debt on a complete step is accepted");
  assert.strictEqual(r.outcome, D.DELTA_ACCEPTED);
  assert.strictEqual(r.events.some((e) => e.kind === "step_status"), false, "no step_status event");
  const keys = r.events.filter((e) => e.kind === "step_annotation").map((e) => e.key);
  assert.deepStrictEqual(keys, ["warnings_accepted_reason", "review_scope_manifest", "token", "reopen_reason", "review_delta_due"]);
  assert.strictEqual(r.events[0].value, "fixture accept");
  assert.deepStrictEqual(r.events.find((e) => e.key === "review_scope_manifest").value.files, files);
  assert.strictEqual(r.events.find((e) => e.key === "review_delta_due").value, null);
  const last = r.events[r.events.length - 1];
  assert.deepStrictEqual([last.kind, last.formats, last.reason], ["review_residual_accept", ["test-review"], "fixture accept"]);
});
caseEnd();

caseBegin("delta-accept-dropped-pending-and-refusals", "hooks/workflow-state/state-io/review-tests-delta.js");
test("deltaAccept: a pending Dropped is debt; no debt, warnings or an incomplete step give null; acceptDropped settles it", () => {
  const sid = session("dp");
  writeRows(sid, [row(0, "full", 1)]);
  assert.strictEqual(accept(sid, { files: FILES }), null, "a passing full round leaves no debt");
  writeRows(sid, SPENT());
  drop(sid);
  const r = accept(sid, { files: FILES });
  assert.ok(r && r.outcome === D.DELTA_ACCEPTED, "a pending Dropped record with no budget left is debt");
  assert.deepStrictEqual(r.events.find((e) => e.key === "review_scope_manifest").value.files, FILES);
  D.acceptDropped(sid, "fixture accept");
  const d = REC.readDropped(sid, "test-review");
  assert.deepStrictEqual([d.state, d.record.accept_reason], ["accepted", "fixture accept"]);
  assert.strictEqual(accept(sid, { files: FILES }), null, "an accepted Dropped is no longer debt");
  const w = session("warn");
  writeRows(w, [row(0, "full", 1), row(2, "extra-delta", 2)]);
  F.append(w, [F.note("review_tests", "warnings_summary", "1 HIGH")]);
  assert.strictEqual(accept(w), null, "a step with warnings goes through the warnings path, not the delta path");
  const p = session("pend", "review_tests");
  writeRows(p, [row(0, "full", 1), row(2, "extra-delta", 2)]);
  assert.strictEqual(accept(p), null, "review_tests not complete");
  D.acceptDropped(p, "x");
  assert.strictEqual(REC.readDropped(p, "test-review").state, "none", "no record -> nothing to accept");
});
caseEnd();

// Step 19-3: which pending Dropped the user may accept, and which one only a re-run may settle.
const DROPPED_SCENES = [
  { name: "a round left under the cap", rows: OPEN, over: false, acceptable: false },
  { name: "approved, the extra slot left", rows: () => [capped(0, "full", 1, 3)], over: false, acceptable: false },
  { name: "no round recorded yet", rows: null, over: false, acceptable: false },
  { name: "the cap spent", rows: SPENT, over: false, acceptable: true },
  { name: "the extra slot spent", rows: () => [capped(0, "full", 1, 3), capped(0, "extra-delta", 2, 3)], over: false, acceptable: true },
  { name: "over the limit with rounds left", rows: OPEN, over: true, acceptable: true },
  { name: "old rows without a cap", rows: () => [row(1, "full", 1)], over: false, acceptable: true },
];
function scene(tag, c) {
  const sid = session(tag);
  if (c.rows) writeRows(sid, c.rows());
  drop(sid, c.over ? { over_limit: true } : {});
  return sid;
}

caseBegin("delta-accept-needs-spent-budget-or-over-limit", "hooks/workflow-state/state-io/review-tests-delta.js");
test("a pending Dropped is debt only when no round can send it any more", () => {
  for (const c of DROPPED_SCENES) {
    const r = accept(scene("debt", c), { files: FILES });
    assert.strictEqual(r === null ? null : r.outcome, c.acceptable ? D.DELTA_ACCEPTED : null, c.name);
  }
});
test("acceptDropped leaves a Dropped that can still be sent", () => {
  for (const c of DROPPED_SCENES) {
    const sid = scene("acc", c);
    D.acceptDropped(sid, "fixture accept");
    assert.strictEqual(droppedState(sid), c.acceptable ? "accepted" : "pending", c.name);
  }
});
caseEnd();

caseBegin("delta-accept-without-files-writes-nothing", "hooks/workflow-state/state-io/review-tests-delta.js");
test("deltaAccept without a manifest is MANIFEST_UNAVAILABLE with no event, for both kinds of debt", () => {
  const { CLEAR_OUTCOME } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const residual = session("nf-xd");
  writeRows(residual, [capped(0, "full", 1, 3), capped(2, "extra-delta", 2, 3)]);
  const spent = scene("nf-dp", DROPPED_SCENES.find((c) => c.name === "the cap spent"));
  for (const [name, sid] of [["extra-delta residual", residual], ["pending Dropped", spent]]) {
    const r = accept(sid);
    assert.ok(r, `${name}: the debt is still reported`);
    assert.strictEqual(r.outcome, CLEAR_OUTCOME.MANIFEST_UNAVAILABLE, name);
    assert.deepStrictEqual(r.events, [], `${name}: nothing to write`);
  }
});
test("a complete review_tests with no debt still has nothing to accept without a manifest", () => {
  const sid = session("nf-none");
  writeRows(sid, [capped(0, "full", 1, 3)]);
  assert.strictEqual(accept(sid), null);
});
caseEnd();
