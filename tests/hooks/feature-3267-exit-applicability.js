#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/exit-applicability.js, hooks/workflow-state/reentry/round-record.js
// Tags: TL1, step-reentry, reentry-exit, exit-applicability, pure-function, table-driven, scope:issue-specific, pwsh-not-required
// #3267 S2 / S2a / S2b: judge({step, kind, view, events, rows, probe}) -> {applicable, reason, formats, residual}
// decides whether an exit (an accept sentinel) applies to a step; residualOf(rows, window) decides whether
// the last row of the current window left concerns (exit 1 / 2 / 6, or isNonApproved(verdict) on an old row).
// Assumed input shapes (the plan fixes only the names): view = the state view ({created_at, steps}); events =
// the event stream; rows = { <record format>: rows[] | null }, null meaning the record could not be read;
// an over-limit accept is passed as overLimit: true (its reason text also carries "over-limit");
// window = { openSeq, openAt, reentry } as reenters.js windowOf builds it plus the step's current reentry.
// run-tests-unrunnable on a failing run receives sid (#3093 S9); the retired baseline-unobserved kind is unknown.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const JUDGE = "hooks/workflow-state/reentry/exit-applicability.js";
const RECORD = "hooks/workflow-state/reentry/round-record.js";
const judgeFn = () => F.need(JUDGE, "judge");
const residualFn = () => F.need(RECORD, "residualOf");

const CREATED = F.isoAt(0);
const RE = (step) => ({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3267", provenance: "declared", origin: "fixture-3267" });
const stream = (list) => list.map((e, i) => Object.assign({ at: F.isoAt(i + 1) }, e, { seq: i + 1 }));
const reentriesOf = (events, step) => events.filter((e) => e.kind === "step_reentry" && e.step === step).length;
// row(format, exit, opts) — a schema-2 row of the step's current reentry, inside the window.
function row(format, exit, opts) {
  const o = opts || {};
  const reentry = o.reentry || 0;
  return {
    schema_version: 2, format, reentry, reentry_cause: reentry ? "reset" : "", round: o.round || 1,
    fingerprint: "a".repeat(40), verdict: o.verdict || (exit === 0 ? "APPROVED" : "NEEDS_REVISION"),
    exit: exit === undefined ? null : exit, source: "codex", at: o.at || F.isoAt(500 + (o.round || 1)),
  };
}
const view = (steps) => ({ created_at: CREATED, steps: steps || {} });
const pending = (extra) => Object.assign({ status: "pending" }, extra || {});
// call(input) — judge with the defaults filled in; events default to none, rows to empty records.
function call(input) {
  const events = stream(input.events || []);
  return judgeFn()(Object.assign({ view: view(), rows: {}, probe: {} }, input, { events }));
}
const HELD = (step) => [RE(step), RE(step), RE(step)];

caseBegin("residual-of-last-row", "hooks/workflow-state/reentry/round-record.js");
test("residualOf: the last row of the window decides; exit 1 / 2 / 6 leave a residual, exit 0 does not", () => {
  const residualOf = residualFn();
  const win = { openSeq: 0, openAt: CREATED, reentry: 0 };
  for (const exit of [1, 2, 6]) assert.ok(residualOf([row("detail-plan", exit)], win), `exit ${exit}: residual`);
  assert.ok(!residualOf([row("detail-plan", 0)], win), "exit 0: no residual");
  assert.ok(!residualOf([], win), "no row: no residual");
  const r1 = row("detail-plan", 1, { round: 1 });
  const r2 = row("detail-plan", 0, { round: 2 });
  assert.ok(!residualOf([r1, r2], win), "an approval after a revision round: no residual");
  assert.ok(residualOf([r2, Object.assign(row("detail-plan", 2, { round: 3 }))], win), "a later exit 2 row: residual");
});
test("residualOf: an old row without exit falls back to isNonApproved(verdict) of its format", () => {
  const residualOf = residualFn();
  const win = { openSeq: 0, openAt: CREATED, reentry: 0 };
  const old = (format, verdict) => { const r = row(format, undefined, { verdict }); delete r.exit; return r; };
  assert.ok(residualOf([old("detail-plan", "NEEDS_REVISION")], win), "absent exit, NEEDS_REVISION: residual");
  assert.ok(residualOf([row("detail-plan", undefined, { verdict: "NEEDS_REVISION" })], win), "exit null, NEEDS_REVISION: residual");
  assert.ok(residualOf([old("outline-plan", "MISSING_ALTERNATIVE")], win), "outline MISSING_ALTERNATIVE: residual");
  assert.ok(!residualOf([old("detail-plan", "APPROVED")], win), "APPROVED: no residual");
});
test("residualOf: a row before the window open does not count", () => {
  const residualOf = residualFn();
  const before = row("detail-plan", 1, { at: F.isoAt(10) });
  const win = { openSeq: 20, openAt: F.isoAt(20), reentry: 0 };
  assert.ok(!residualOf([before], win), "only a row before the window: no residual");
  assert.ok(residualOf([before, row("detail-plan", 6, { at: F.isoAt(30) })], win), "a row in the window: residual");
  assert.ok(!residualOf([row("detail-plan", 1, { at: F.isoAt(30) }), Object.assign(row("detail-plan", 0, { at: F.isoAt(40), round: 2 }))], win),
    "the last row in the window is approved: no residual");
});
caseEnd();

caseBegin("review-residual-by-step", "hooks/workflow-state/reentry/exit-applicability.js");
test("review-residual applies to outline / detail / review_security with a residual format and returns ledger names", () => {
  const ROWS = [ // [label, step, rows, applicable, formats]
    ["outline residual", "outline", { "outline-plan": [row("outline-plan", 2)] }, true, ["outline-plan"]],
    ["outline approved", "outline", { "outline-plan": [row("outline-plan", 0)] }, false, null],
    ["outline no review", "outline", { "outline-plan": [] }, false, null],
    ["detail: detail-plan only", "detail", { "detail-plan": [row("detail-plan", 6)], "security-plan": [row("security-plan", 0)] }, true, ["detail-plan"]],
    ["detail: security-plan only", "detail", { "detail-plan": [row("detail-plan", 0)], "security-plan": [row("security-plan", 1)] }, true, ["security-plan"]],
    ["detail: both", "detail", { "detail-plan": [row("detail-plan", 2)], "security-plan": [row("security-plan", 2)] }, true, ["detail-plan", "security-plan"]],
    ["review_security residual", "review_security", { "security-code": [row("security-code", 6)] }, true, ["review-security-shared"]],
    ["review_security approved", "review_security", { "security-code": [row("security-code", 0)] }, false, null],
    ["review_tests is not a residual step", "review_tests", { "test-review": [row("test-review", 2)] }, false, null],
    ["write_code has no review", "write_code", {}, false, null],
  ];
  for (const [label, step, rows, applicable, formats] of ROWS) {
    const r = call({ step, kind: "review-residual", view: view({ [step]: pending() }), rows });
    assert.strictEqual(r.applicable, applicable, `${label}: applicable`);
    if (formats) {
      assert.deepStrictEqual([...r.formats].sort(), [...formats].sort(), `${label}: formats are ledger names`);
      assert.ok(r.residual, `${label}: residual reported`);
    }
  }
});
test("review_security formats never carry the record name security-code", () => {
  const r = call({ step: "review_security", kind: "review-residual", view: view({ review_security: pending() }),
    rows: { "security-code": [row("security-code", 1)] } });
  assert.deepStrictEqual(r.formats, ["review-security-shared"]);
});
caseEnd();

caseBegin("other-kinds", "hooks/workflow-state/reentry/exit-applicability.js");
test("reentry-approval applies only while the step is held", () => {
  const ev2 = [RE("write_code"), RE("write_code")];
  assert.strictEqual(call({ step: "write_code", kind: "reentry-approval", events: ev2 }).applicable, false, "2 reentries: not held");
  assert.strictEqual(call({ step: "write_code", kind: "reentry-approval", events: HELD("write_code") }).applicable, true, "3: held");
  const after = [...HELD("write_code"), { kind: "reentry_approval", step: "write_code", reason: "ok", over_limit: true,
    accept: "reentry-approval", provenance: "declared", origin: "reentry-approval-sentinel" }];
  assert.strictEqual(call({ step: "write_code", kind: "reentry-approval", events: after }).applicable, false, "approved: no longer held");
});
test("review-tests-warnings: the clearBranch states, or a pending step whose window review left a residual", () => {
  const T = "test-review";
  const ROWS = [ // [label, entry, rows, applicable]
    ["reopened by write_code", pending({ reopen_reason: "write-code-stale" }), {}, true],
    ["warnings recorded", { status: "complete", warnings_summary: "W1 weak assertion" }, {}, true],
    ["pending after a reset, residual in the window", pending(), { [T]: [row(T, 2)] }, true],
    ["pending after a reset, exit 6 in the window", pending(), { [T]: [row(T, 6)] }, true],
    ["pending, window review approved", pending(), { [T]: [row(T, 0)] }, false],
    ["pending, no review in the window", pending(), { [T]: [] }, false],
    ["complete with nothing to clear", { status: "complete" }, { [T]: [row(T, 0)] }, false],
  ];
  for (const [label, entry, rows, applicable] of ROWS) {
    const r = call({ step: "review_tests", kind: "review-tests-warnings", view: view({ review_tests: entry }), rows });
    assert.strictEqual(r.applicable, applicable, `${label}: applicable`);
  }
});
test("run-tests-unrunnable carries its handler's annotation conditions; the retired baseline-unobserved kind never applies", () => {
  const U = "run-tests-unrunnable";
  const ok = pending({ run_outcome: "unrunnable", unrunnable_count: 2, unrunnable_missing_files: 0 });
  assert.strictEqual(call({ step: "run_tests", kind: U, view: view({ run_tests: ok }) }).applicable, true, "unrunnable pending");
  assert.strictEqual(call({ step: "run_tests", kind: U, view: view({ run_tests: pending({ run_outcome: "fail", last_run_failed: true }) }) }).applicable,
    false, "a failing run without a baseline classification");
  assert.strictEqual(call({ step: "run_tests", kind: U, view: view({ run_tests: { status: "complete" } }) }).applicable, false, "already complete");
  const B = "run-tests-baseline-unobserved";
  const r = call({ step: "run_tests", kind: B, view: view({ run_tests: ok }) });
  assert.deepStrictEqual([r.applicable, r.reason], [false, "unknown-kind"], "#3093: the retired kind is unknown");
});
// #3093 S9: a failing run whose remaining rows are all block rows (unmatchable, scope inside/undeterminable) takes
// the generic run-tests-unrunnable exit; a rerun row (budget-exhausted) is a block row too, a pending non-block row refuses it.
test("run-tests-unrunnable applies to a failing run whose classification leaves only block rows (#3093)", () => {
  const blockRow = (p) => ({ path: p, class: "undetermined", detail: "unrunnable-at-base", new_lines: { count: 0, head: [] },
    base_observation: "not-observed", scope: "inside", scope_digest: "d".repeat(64) });
  const entry = (rows) => pending({ run_outcome: "fail", last_run_failed: true, failing_tests: rows.map((x) => x.path), unrunnable_count: 0,
    baseline_classification: { base: "f".repeat(40), head: "c".repeat(40), entries: rows } });
  const sid = `f3267-block-${process.pid}`;
  const at = (e) => call({ step: "run_tests", kind: "run-tests-unrunnable", sid, view: view({ run_tests: e }) });
  const blockOnly = at(entry([blockRow("tests/bin/a.sh")]));
  assert.strictEqual(blockOnly.applicable, true, `block rows only: applicable (${blockOnly.reason})`);
  const rerun = { path: "tests/bin/b.sh", class: "undetermined", detail: "budget-exhausted", new_lines: { count: 0, head: [] },
    base_observation: "not-observed", scope: "-", scope_digest: "-" };
  const withRerun = at(entry([blockRow("tests/bin/a.sh"), rerun]));
  assert.strictEqual(withRerun.applicable, true, `a re-run row is a block row too: applicable (${withRerun.reason})`);
  const broken = { path: "tests/bin/c.sh", class: "broken", detail: "base-pass", new_lines: { count: 0, head: [] },
    base_observation: "observed", scope: "-", scope_digest: "-" };
  assert.strictEqual(at(entry([rerun, broken])).applicable, false, "a pending non-block row left: not applicable");
});
caseEnd();

caseBegin("over-limit-needs-held", "hooks/workflow-state/reentry/exit-applicability.js");
test("an over-limit accept on a step that is not held does not apply, whatever the kind", () => {
  const T = "test-review";
  const ROWS = [ // [kind, step, entry, rows]
    ["review-residual", "detail", pending(), (re) => ({ "detail-plan": [row("detail-plan", 2, { reentry: re })] })],
    ["review-tests-warnings", "review_tests", pending({ reopen_reason: "write-code-stale" }), (re) => ({ [T]: [row(T, 2, { reentry: re })] })],
    ["run-tests-unrunnable", "run_tests", pending({ run_outcome: "unrunnable", unrunnable_count: 1, unrunnable_missing_files: 0 }), () => ({})],
  ];
  for (const [kind, step, entry, rowsOf] of ROWS) {
    const base = { step, kind, view: view({ [step]: entry }), reason: `step=${step} kind=${kind} over-limit fixture` };
    const notHeld = [RE(step)];
    assert.strictEqual(call(Object.assign({}, base, { events: notHeld, rows: rowsOf(reentriesOf(notHeld, step)) })).applicable, true,
      `${kind}: applicable without over-limit`);
    const r = call(Object.assign({}, base, { events: notHeld, rows: rowsOf(1), overLimit: true }));
    assert.strictEqual(r.applicable, false, `${kind}: over-limit while not held`);
    assert.notStrictEqual(r.reason, "undeterminable", `${kind}: a decided refusal, not undeterminable`);
    const held = call(Object.assign({}, base, { events: HELD(step), rows: rowsOf(3), overLimit: true }));
    assert.strictEqual(held.applicable, true, `${kind}: over-limit while held applies`);
  }
});
caseEnd();

caseBegin("undeterminable", "hooks/workflow-state/reentry/exit-applicability.js");
test("an unreadable round record yields applicable:false with reason undeterminable (S7 denies it)", () => {
  const ROWS = [ // [step, kind, entry, rows]
    ["outline", "review-residual", pending(), { "outline-plan": null }],
    ["detail", "review-residual", pending(), { "detail-plan": null, "security-plan": [row("security-plan", 0)] }],
    ["review_security", "review-residual", pending(), { "security-code": null }],
    ["review_tests", "review-tests-warnings", pending(), { "test-review": null }],
  ];
  for (const [step, kind, entry, rows] of ROWS) {
    const r = call({ step, kind, view: view({ [step]: entry }), rows });
    assert.strictEqual(r.applicable, false, `${step}/${kind}: not applicable`);
    assert.strictEqual(r.reason, "undeterminable", `${step}/${kind}: reason`);
  }
});
test("one unreadable format of a two-format step makes the whole judgment undeterminable", () => {
  // detail-plan unreadable: the residual of detail cannot be fully decided, so no partial formats list is returned.
  const r = call({ step: "detail", kind: "review-residual", view: view({ detail: pending() }),
    rows: { "detail-plan": null, "security-plan": [row("security-plan", 2)] } });
  assert.strictEqual(r.reason, "undeterminable", "fail-closed: never a partial formats list");
});
caseEnd();

// #3267 case 1: a reset appends step_reentry (the step's reentry becomes N+1) but writes no review row, so the
// window's last row still carries reentry N. residualOf / lastRowIn read the window's last row whatever its
// reentry; the window (cycle_boundary .. now) is the only range.
caseBegin("window-last-row-across-reentry", "hooks/workflow-state/reentry/round-record.js");
test("residualOf / lastRowIn: the window's last row decides even when its reentry is behind the step's", () => {
  const residualOf = residualFn();
  const lastRowIn = F.need(RECORD, "lastRowIn");
  const win = { openSeq: 0, openAt: CREATED, reentry: 1 };
  const prev = row("detail-plan", 2, { reentry: 0, at: F.isoAt(0) });
  assert.ok(residualOf([prev], win), "a reentry 0 exit 2 row, read in reentry 1: residual");
  assert.deepStrictEqual(lastRowIn([prev], win), prev, "lastRowIn returns that row");
  const approvedAfter = row("detail-plan", 0, { reentry: 1, at: F.isoAt(600) });
  assert.ok(!residualOf([prev, approvedAfter], win), "a later approved row of reentry 1 wins: no residual");
  const resAfter = row("detail-plan", 6, { reentry: 1, at: F.isoAt(600) });
  assert.ok(residualOf([row("detail-plan", 0, { at: F.isoAt(0) }), resAfter], win), "a later exit 6 row wins: residual");
  const held = { openSeq: 0, openAt: CREATED, reentry: 3 };
  assert.ok(residualOf([row("detail-plan", 6, { reentry: 2, at: F.isoAt(0) })], held), "held (reentry 3) reads the reentry 2 row");
});
test("judge: a reset after the review keeps the residual of the window's last row (review-residual, held, review-tests-warnings)", () => {
  const at0 = { at: F.isoAt(0) };
  const d = call({ step: "detail", kind: "review-residual", view: view({ detail: pending() }), events: [RE("detail")],
    rows: { "detail-plan": [row("detail-plan", 2, at0)], "security-plan": [row("security-plan", 0, at0)] } });
  assert.strictEqual(d.applicable, true, `detail after one reset: applicable (${d.reason})`);
  assert.deepStrictEqual(d.formats, ["detail-plan"], "detail-plan only");
  const h = call({ step: "detail", kind: "review-residual", view: view({ detail: pending() }), events: HELD("detail"), overLimit: true,
    rows: { "detail-plan": [row("detail-plan", 6, { reentry: 2, at: F.isoAt(0) })], "security-plan": [] } });
  assert.strictEqual(h.applicable, true, `held detail, the reentry 2 row exit 6, over-limit: applicable (${h.reason})`);
  const t = call({ step: "review_tests", kind: "review-tests-warnings", view: view({ review_tests: pending() }), events: [RE("review_tests")],
    rows: { "test-review": [row("test-review", 2, at0)] } });
  assert.deepStrictEqual([t.applicable, t.reason], [true, "reset-residual"], "review_tests after one reset: reset-residual");
  const s = call({ step: "review_security", kind: "review-residual", view: view({ review_security: pending() }), events: [RE("review_security")],
    rows: { "security-code": [row("security-code", 0, at0)] } });
  assert.strictEqual(s.applicable, false, "an approved last row stays no-residual after the reset");
});
caseEnd();

// #3267 S2b (case 2a): an in_progress review_tests is judged by reviewRecoveryEvidence(sid, {}) — ok or
// stale-evidence apply (the handler pins the fingerprint); no-evidence applies only with a warnings_summary
// (else nothing-to-clear); any other refusal is "evidence-refused". Assumed: judge calls the export of
// hooks/workflow-state/state-io/review-tests.js at call time, so a stub installed on the module is honoured.
const RT = F.mod("hooks/workflow-state/state-io/review-tests.js");
const CD = F.mod("hooks/workflow-state/state-io/control-dir.js");
let sidN = 0;
const sidOf = (tag) => `f3267ea-${tag}-${process.pid}-${++sidN}`;
const writeMarker = (sid, name, rc, fp) => require("node:fs").writeFileSync(CD.controlPath(sid, name, { forWrite: true }), `${rc}\n${fp || ""}\n`);
const inProgress = (sid, extra) => call({ step: "review_tests", kind: "review-tests-warnings", sid,
  view: view({ review_tests: Object.assign({ status: "in_progress" }, extra || {}) }), rows: { "test-review": [] } });
caseBegin("in-progress-recovery-evidence", "hooks/workflow-state/reentry/exit-applicability.js");
test("in_progress: the recovery evidence decides; no marker and no warnings is nothing-to-clear", () => {
  const none = inProgress(sidOf("none"));
  assert.deepStrictEqual([none.applicable, none.reason], [false, "nothing-to-clear"], "no evidence, no warnings: nothing to clear");
  const warned = inProgress(sidOf("warn"), { warnings_summary: "W1 weak assertion" });
  assert.strictEqual(warned.applicable, true, "no evidence but a warnings_summary: applicable");
  const term = sidOf("term");
  writeMarker(term, "test-review-terminal.txt", "2", "e".repeat(40));
  assert.strictEqual(inProgress(term).applicable, true, "terminal rc 2: applicable");
  const cont = sidOf("cont");
  writeMarker(cont, "test-review-continuing.txt", "1", "e".repeat(40));
  assert.strictEqual(inProgress(cont).applicable, true, "continuing rc 1 is stale without a fingerprint: applicable");
});
test("in_progress: a named evidence refusal is evidence-refused; judge asks reviewRecoveryEvidence(sid, {})", () => {
  const orig = RT.reviewRecoveryEvidence;
  const calls = [];
  RT.reviewRecoveryEvidence = (sid, opts) => { calls.push([sid, opts]); return { ok: false, source: null, reason: "fallback-raw-unowned" }; };
  let r;
  const sid = sidOf("refused");
  try {
    r = inProgress(sid);
  } finally {
    RT.reviewRecoveryEvidence = orig;
  }
  assert.deepStrictEqual([r.applicable, r.reason], [false, "evidence-refused"], "refused evidence: not applicable");
  assert.ok(calls.length >= 1 && calls[0][0] === sid, `asked for this session's evidence (${JSON.stringify(calls)})`);
  assert.ok(!calls[0][1] || !calls[0][1].fingerprint, "without a fingerprint");
});
caseEnd();

caseBegin("record-over-ledger", "hooks/workflow-state/reentry/exit-applicability.js");
test("the round record decides the residual; an empty ledger does not override it", () => {
  const probe = { ledgerOpen: { "outline-plan": 0, "detail-plan": 0, "review-security-shared": 0, "test-review": 0 } };
  const ROWS = [ // [step, kind, rows, formats]
    ["outline", "review-residual", { "outline-plan": [row("outline-plan", 2)] }, ["outline-plan"]],
    ["review_security", "review-residual", { "security-code": [row("security-code", 6)] }, ["review-security-shared"]],
  ];
  for (const [step, kind, rows, formats] of ROWS) {
    const r = call({ step, kind, view: view({ [step]: pending() }), rows, probe });
    assert.strictEqual(r.applicable, true, `${step}: applicable with 0 ledger rows`);
    assert.ok(r.residual, `${step}: residual from the record`);
    assert.deepStrictEqual(r.formats, formats, `${step}: formats`);
  }
  const t = call({ step: "review_tests", kind: "review-tests-warnings", view: view({ review_tests: pending() }),
    rows: { "test-review": [row("test-review", 2)] }, probe });
  assert.strictEqual(t.applicable, true, "review_tests: applicable with 0 ledger rows");
});
caseEnd();
