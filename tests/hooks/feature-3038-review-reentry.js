#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/reenters.js, hooks/workflow-state/reentry/count.js, hooks/workflow-state/reentry/record.js, hooks/workflow-mark/reset-handler.js
// Tags: TL2, reset-from, step-reentry, review-rounds, reentry-limit, fail-closed, table-driven, scope:issue-specific, pwsh-not-required, review-cycle
// #3038 path 3a (detail S3-1..S3-4): a step a reset takes back reenters when it was complete or when its
// review record holds a row in the current window, so the next review starts at round 1. The same rule
// drives the reset handler, limitSteps and withReentry (next-step --reset, the workflow_init downstream
// reset). PM condition 2: only a pending step with a review format reads the record; a read failure
// other than ENOENT throws (naming the record), and each caller refuses without writing.
// TL3 gap: the codex review loop itself is not run; review-rounds rows are written straight into the record.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const T = require("./feature-3038-trusted-skip/fixture");
const { withConfirmEnv } = require("../lib/confirm-env-fixture");
const { X, F, E } = T;
after(() => { E.cleanup(); restore(); });

const FORMATS = { "outline-plan": "outline", "detail-plan": "detail", "security-plan": "detail", "test-review": "review_tests", "security-code": "review_security" };
let n = 0;
const sess = (tag, current, extra) => {
  const sid = X.session(`r-${tag}-${++n}`, current, []);
  if (extra && extra.length) F.append(sid, extra);
  return sid;
};
const priorReentries = (step, k) => Array.from({ length: k }, (_, i) => X.reentryEv(step, "reset", `reset:fixture-prior-${++n}-${i}`));
const reenters = (name) => F.need("hooks/workflow-state/reentry/reenters.js", name);
const limitSteps = (sid, target) => X.reentry("limitSteps")(F.read(sid), X.events(sid), target, sid);
const count = (sid, step) => X.reentries(sid, step).length;
const OFF = { cfg: E.CFG_OFF };
const id = (tag) => `toolu_r_${tag}_${++n}`;

// The boundary table of detail T3, at current detail with a reset to outline (outline complete).
// rows(sid) writes the record state of the row; reenter / counts are the expected columns.
const BOUNDARY = [
  ["complete", "branching_complete", 0, () => {}, true],
  ["pending, row in the current window", "detail", 0, (sid) => T.rowNow(sid, "detail-plan", 0, 1), true],
  ["pending, row only in the previous window", "detail", 1, (sid) => T.rowNow(sid, "detail-plan", 0, 1), false],
  ["pending, no row", "detail", 0, () => {}, false],
];

caseBegin("boundary-reset-handler", "hooks/workflow-mark/reset-handler.js");
test("reset handler: step_reentry of detail per the boundary table, and none on the immediate retry", () => {
  for (const [label, current, prior, rows, reenter] of BOUNDARY) {
    const sid = sess("bh", current, priorReentries("detail", prior));
    rows(sid);
    const before = count(sid, "detail");
    T.expectApplied(sid, "outline", OFF, label);
    assert.strictEqual(count(sid, "detail") - before, reenter ? 1 : 0, `${label}: step_reentry of detail`);
    if (!reenter) continue;
    const mid = count(sid, "detail");
    T.expectApplied(sid, "research", OFF, `${label}: the immediate retry`);
    assert.strictEqual(count(sid, "detail"), mid, `${label}: the retry finds no row in the new window and records nothing`);
  }
});
caseEnd();

caseBegin("boundary-limit", "hooks/workflow-state/reentry/count.js");
test("limitSteps(view, events, target, sid) counts detail only when it reenters", () => {
  for (const [label, current, , , reenter] of BOUNDARY) {
    const sid = sess("bl", current, priorReentries("detail", 2));
    if (label.startsWith("pending, row in")) T.rowNow(sid, "detail-plan", 2, 1);
    if (label.startsWith("pending, row only")) T.rowNow(sid, "detail-plan", 1, 1);
    assert.strictEqual(limitSteps(sid, "outline").includes("detail"), reenter, `${label}: ${JSON.stringify(limitSteps(sid, "outline"))}`);
  }
  assert.throws(() => X.reentry("limitSteps")(F.read(sess("nosid", "detail")), [], "outline"), /sid/i, "a call without sid throws");
});
caseEnd();

caseBegin("limit-ask-approve-apply", "hooks/workflow-mark/reset-handler.js");
test("a pending detail with a current-window row at the limit: refused without an ask, asked, approved, applied", () => {
  const sid = sess("lim", "detail", priorReentries("detail", 2));
  T.rowNow(sid, "detail-plan", 2, 1);
  const refused = T.expectRefused(sid, "outline", OFF, "no ask");
  assert.match(refused, /reentry-limit/, refused);
  const t = id("lim");
  const g = X.runGate(E, sid, X.bash(X.resetCmd("outline"), t), { cfg: E.CFG_OFF });
  assert.strictEqual(g.decision, "ask", JSON.stringify(g));
  assert.match(g.reason, /reentry-limit: detail/, g.reason);
  T.expectApplied(sid, "outline", { cfg: E.CFG_OFF, id: t }, "approved");
  const last = X.reentries(sid, "detail").pop();
  assert.strictEqual(last.approved_by, "reset-gate", JSON.stringify(last));
});
caseEnd();

caseBegin("every-format-round-one", "hooks/workflow-mark/reset-handler.js");
test("every STEP_OF_FORMAT format: rows in the current window, reset upstream, nextRound is 1", () => {
  const PREV = { outline: "research", detail: "outline", review_tests: "write_tests", review_security: "run_tests" };
  for (const [format, step] of Object.entries(FORMATS)) {
    const sid = sess(`fmt-${format}`, step);
    T.rowNow(sid, format, 0, 1);
    T.rowNow(sid, format, 0, 2);
    assert.strictEqual(T.store().nextRound({ sid, format }).round, 3, `${format}: before the reset`);
    T.expectApplied(sid, PREV[step], OFF, format);
    const nr = T.store().nextRound({ sid, format });
    assert.strictEqual(nr.round, 1, `${format}: the review after the reset starts at round 1: ${JSON.stringify(nr)}`);
    assert.strictEqual(nr.reentry, 1, `${format}: reentry 1`);
  }
});
caseEnd();

caseBegin("next-step-reset-boundary", "hooks/workflow-state/reentry/record.js");
test("next-step --reset of a pending detail: step_reentry only with a current-window row", () => {
  const withRow = sess("nsr", "detail");
  T.rowNow(withRow, "detail-plan", 0, 1);
  const r = X.runNextStep(E, withRow, E.CFG_OFF, ["--reset", "detail"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(count(withRow, "detail"), 1, "the reset records the reentry");
  assert.strictEqual(T.store().nextRound({ sid: withRow, format: "detail-plan" }).round, 1);
  const noRow = sess("nsr0", "detail");
  assert.strictEqual(X.runNextStep(E, noRow, E.CFG_OFF, ["--reset", "detail"]).status, 0);
  assert.strictEqual(count(noRow, "detail"), 0, "no row, no reentry");
});
caseEnd();

caseBegin("workflow-init-downstream-boundary", "hooks/workflow-state/reentry/record.js");
test("workflow_init re-completion: the pending detail with a current-window row reenters, review_tests without one does not", () => {
  const sid = sess("wi", "detail");
  T.rowNow(sid, "detail-plan", 0, 1);
  const rsv = F.need("hooks/workflow-state/record-step-verdict.js", "recordStepVerdict");
  const res = withConfirmEnv(E.CFG_OFF, () => rsv(sid, "workflow_init", "complete", { gate: "sentinel" }));
  assert.ok(res.ok && !res.kind, JSON.stringify(res));
  assert.strictEqual(count(sid, "detail"), 1, "detail reenters");
  assert.strictEqual(count(sid, "outline"), 1, "outline (complete) reenters");
  assert.strictEqual(count(sid, "review_tests"), 0, "no row, no reentry");
});
caseEnd();

caseBegin("reenters-branches", "hooks/workflow-state/reentry/reenters.js");
test("PM 2: reentersOnReset reads the record only for a pending step that has a format", () => {
  const sid = sess("br", "detail");
  for (const f of Object.keys(FORMATS)) T.breakRecord(sid, f);
  try {
    const ev = X.events(sid);
    const view = F.read(sid);
    const fn = reenters("reentersOnReset");
    assert.strictEqual(fn(sid, ev, view, "outline"), true, "complete: true without reading");
    assert.strictEqual(fn(sid, ev, view, "branching_complete"), false, "no format: false without reading");
    assert.strictEqual(fn(sid, ev, view, "write_code"), false, "no format (pending): false without reading");
    assert.throws(() => fn(sid, ev, view, "detail"), (e) => /detail-plan-review-rounds\.jsonl/.test(String(e && e.message)),
      "a pending step with a format reads strict; the error names the record");
    assert.throws(() => reenters("stepsReenteringFrom")(sid, ev, view, F.idx("outline")), /review-rounds\.jsonl/);
  } finally {
    for (const f of Object.keys(FORMATS)) T.fixRecord(sid, f);
  }
  fs.appendFileSync(T.recordPath(sid, "detail-plan"), "{not json\n");
  const fn = reenters("reentersOnReset");
  assert.strictEqual(fn(sid, X.events(sid), F.read(sid), "detail"), false, "a bad JSON line is skipped, not thrown");
  T.rowNow(sid, "detail-plan", 0, 1);
  assert.strictEqual(fn(sid, X.events(sid), F.read(sid), "detail"), true, "a well-formed row in the window counts beside a bad line");
  assert.deepStrictEqual(reenters("stepsReenteringFrom")(sid, X.events(sid), F.read(sid), F.idx("outline")), ["outline", "detail"]);
});
caseEnd();

caseBegin("read-failure-callers", "hooks/workflow-mark/reset-handler.js");
test("PM 2 callers: a broken detail-plan record refuses at the gate, the handler, next-step --reset and the init reset", () => {
  const sid = sess("rf", "detail");
  T.breakRecord(sid, "detail-plan");
  try {
    const g = X.runGate(E, sid, X.bash(X.resetCmd("outline"), id("rf")), { cfg: E.CFG_OFF });
    assert.strictEqual(g.decision, "ask", JSON.stringify(g));
    assert.match(g.reason, /decide-failed/, g.reason);
    assert.strictEqual(X.asks(sid).length, 0, "no reentry_ask");
    const text = T.expectRefused(sid, "outline", OFF, "handler");
    assert.match(text, /reset-from failed/, text);
    assert.match(text, /detail-plan-review-rounds\.jsonl/, text);
    const before = X.events(sid).length;
    const r = X.runNextStep(E, sid, E.CFG_OFF, ["--reset", "detail"]);
    assert.notStrictEqual(r.status, 0, `next-step --reset fails: ${r.stdout}`);
    assert.match(r.stderr, /--reset failed/, r.stderr);
    assert.strictEqual(X.events(sid).length, before, "next-step --reset writes nothing");
    const rsv = F.need("hooks/workflow-state/record-step-verdict.js", "recordStepVerdict");
    const res = withConfirmEnv(E.CFG_OFF, () => rsv(sid, "workflow_init", "complete", { gate: "sentinel" }));
    assert.strictEqual(res.kind, "downstream-reset-failed", JSON.stringify(res));
    assert.match(String(res.detail), /detail-plan-review-rounds\.jsonl/, res.detail);
  } finally {
    T.fixRecord(sid, "detail-plan");
  }
  T.expectApplied(sid, "outline", OFF, "the record is moved aside: the reset applies");
});
caseEnd();

caseBegin("non-reading-callers", "hooks/workflow-state/reentry/record.js");
test("PM 2: a batch over complete or format-less steps reads no record and works with every record broken", () => {
  const sid = sess("nr", "merge_to_main");
  for (const f of Object.keys(FORMATS)) T.breakRecord(sid, f);
  try {
    const dbr = F.need("hooks/workflow-mark/delivery-boundary-reset.js", "resetUserVerificationForDelivery");
    const msg = dbr(sid, "git-push-protected");
    assert.match(msg, /user_verification reset to pending/, msg);
    assert.strictEqual(count(sid, "user_verification"), 1, "the complete step reenters");
    const { appendEvents } = F.mod("hooks/workflow-state/state-io/events");
    const { withReentry } = F.mod("hooks/workflow-state/reentry/record.js");
    const batch = ["write_code", "run_tests"].map((s) => F.st(s, "pending"));
    appendEvents(sid, withReentry(batch, { cause: "reset", prefix: "fixture", sid }), { origin: "fixture-2852" });
    assert.strictEqual(count(sid, "write_code"), 1, "write_code (complete) reenters");
    assert.strictEqual(count(sid, "run_tests"), 1, "run_tests (complete) reenters");
  } finally {
    for (const f of Object.keys(FORMATS)) T.fixRecord(sid, f);
  }
});
caseEnd();

// #3249: round rows are matched against roundWindow (the last cycle_boundary only) and the whole-stream
// reentry number; an inherit clear no longer opens a window, and reviewCycleOf keeps today's value.
// later() — an event time after every row stamped now (the fixture's event times are in the past).
const later = () => new Date(Date.now() + 60000).toISOString();
const cycleOf = (sid) => reenters("reviewCycleOf")(X.events(sid), "detail");
caseBegin("round-window-is-cycle", "hooks/workflow-state/reentry/reenters.js");
test("a previous cycle's rows match neither reentersOnReset nor readReentry; the reentry number is the whole stream's", () => {
  const sid = sess("cyc", "detail", priorReentries("detail", 1));
  T.rowNow(sid, "detail-plan", 1, 1);
  assert.strictEqual(reenters("reentersOnReset")(sid, X.events(sid), F.read(sid), "detail"), true, "control: the row is in the window");
  const before = cycleOf(sid);
  F.append(sid, [Object.assign({ at: later() }, F.cycleBoundary(1))]);
  assert.strictEqual(cycleOf(sid), before + 1, "reviewCycleOf: the boundary moves it by one, as today");
  assert.strictEqual(reenters("reentersOnReset")(sid, X.events(sid), F.read(sid), "detail"), false, "the previous cycle's row is out");
  const nr = T.store().nextRound({ sid, format: "detail-plan" });
  assert.strictEqual(nr.round, 1, `the next cycle starts at round 1: ${JSON.stringify(nr)}`);
  assert.strictEqual(nr.reentry, 1, `the reentry number spans the stream, not the cycle: ${JSON.stringify(nr)}`);
});
test("after a session-inherit clear the upstream rows stay visible; reviewCycleOf still moves by one", () => {
  const sid = sess("inh", "detail");
  T.rowNow(sid, "detail-plan", 0, 1);
  const before = cycleOf(sid);
  F.append(sid, [{ at: later(), kind: "step_annotations_cleared", step: "detail", provenance: "declared", origin: "session-inherit" }]);
  assert.strictEqual(cycleOf(sid), before + 1, "reviewCycleOf: the inherit clear moves it by one, as today");
  assert.strictEqual(reenters("reentersOnReset")(sid, X.events(sid), F.read(sid), "detail"), true, "the upstream row still counts");
  const nr = T.store().nextRound({ sid, format: "detail-plan" });
  assert.strictEqual(nr.round, 2, `the review continues after the upstream round: ${JSON.stringify(nr)}`);
  assert.strictEqual(nr.reentry, 0, JSON.stringify(nr));
});
caseEnd();

caseBegin("pending-reentry-passes-schema", "hooks/workflow-state/reentry/record.js");
test("a step_reentry of a pending step passes reentryEventError and the backstop", () => {
  const sid = sess("schema", "detail");
  T.rowNow(sid, "detail-plan", 0, 1);
  const R = F.mod("hooks/workflow-state/reentry/record.js");
  const view = F.read(sid);
  const built = R.withReentry([F.st("detail", "pending")], { cause: "reset", prefix: "fixture", sid })(X.events(sid), view);
  const re = built.filter((e) => e.kind === "step_reentry");
  assert.strictEqual(re.length, 1, `the pending detail with a row reenters: ${JSON.stringify(built)}`);
  assert.strictEqual(R.reentryEventError(re[0]), null);
  assert.doesNotThrow(() => R.assertReentryRecorded(view, built));
  assert.throws(() => R.withReentry([F.st("detail", "pending")], { cause: "reset", prefix: "fixture" })(X.events(sid), view), /sid/i,
    "withReentry without o.sid throws");
});
caseEnd();
