#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/reset-handler.js, hooks/workflow-mark/reset-handler/prior-steps.js, hooks/workflow-gate/commit-gate-steps.js, hooks/workflow-gate/incomplete-steps-message.js
// Tags: TL2, reset-from, trusted-skip, commit-gate, bugfix, table-driven, scope:issue-specific, pwsh-not-required
// #3038 PM condition 5 (detail T5, S1-3): a prior step that is raw skipped before a RESET_FROM keeps its skip
// when the skip is allowed (skippable non-gated, or a trusted gated skip); the commit gate and the next-step
// walk read it as settled. run_tests passes the commit gate only while the staged set is docs-only and
// otherwise points at RESET_FROM_run_tests. A skip outside the skippable set (BUGFIX write_tests /
// review_tests) and an untrusted gated skip refuse the reset.
// TL3 gap: the real git commit through workflow-gate.js is not run; collectIncompleteSteps is called in-process.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const T = require("./feature-3038-trusted-skip/fixture");
const { X, F, E } = T;
after(() => { E.cleanup(); restore(); });

const VALID = F.mod("hooks/workflow-state").VALID_STEPS;
const OFF = { cfg: E.CFG_OFF };

// skipSession(tag, skips, cur, extra) -> sid — every step before cur is complete, except the steps in
// skips, which are skipped by mark-step with a reason; extra events are appended.
function skipSession(tag, skips, cur, extra) {
  const ev = [];
  for (const step of VALID.slice(0, VALID.indexOf(cur))) {
    if (skips.includes(step)) ev.push(F.st(step, "skipped", "mark-step"), F.note(step, "skip_reason", `fixture: ${step} not needed`));
    else ev.push(...F.completeRange(step, VALID[VALID.indexOf(step) + 1]));
  }
  return T.seed(tag, ev.concat(extra || []));
}

// gate(sid, docsOnly) -> { incomplete, message } — the commit-gate step scan in-process.
function gate(sid, docsOnly) {
  const { collectIncompleteSteps } = F.mod("hooks/workflow-gate/commit-gate-steps.js");
  const { getSkippableSteps } = F.mod("hooks/workflow-state/state-io/session-fields.js");
  const { buildIncompleteStepsMessage } = F.mod("hooks/workflow-gate/incomplete-steps-message.js");
  const r = collectIncompleteSteps({
    state: F.read(sid), commitSnapshot: null, sessionId: sid, repoDir: E.REPO, docsOnly, isWip: false,
    skippable: getSkippableSteps(sid),
  });
  return { incomplete: r.incomplete, message: buildIncompleteStepsMessage(r.incomplete, r.incompleteReasons, docsOnly) };
}

const currentStep = (sid) =>
  F.mod("hooks/workflow-state/reconciled-current-step.js").resolveReconciledCurrentStep(F.read(sid), sid, { repoDir: E.REPO });

// expectKept(sid, target, skips, opt, label) — the reset applies, writes no status for the skipped
// steps, leaves them skipped, and the next-step walk lands on the target.
function expectKept(sid, target, skips, opt, label) {
  T.expectApplied(sid, target, opt, label);
  const last = T.resets(sid).pop();
  const written = X.events(sid).filter((e) => e.seq > last.seq && e.kind === "step_status" && skips.includes(e.step));
  assert.deepStrictEqual(written.map((e) => `${e.step}:${e.status}`), [], `${label}: no status written for a kept skip`);
  for (const step of skips) assert.strictEqual(X.statusOf(sid, step), "skipped", `${label}: ${step} stays skipped`);
  const cur = currentStep(sid);
  assert.strictEqual(cur.ok, true, `${label}: the walk reads`);
  assert.strictEqual(cur.step, target, `${label}: the kept skips are settled, the walk stops at the target`);
}

// keptRow(tag, skips, cur, target) — one non-gated row: kept by the reset, passes the commit gate.
function keptRow(tag, skips, cur, target) {
  const sid = skipSession(tag, skips, cur);
  expectKept(sid, target, skips, OFF, tag);
  const g = gate(sid, false);
  for (const step of skips) assert.ok(!g.incomplete.includes(step), `${tag}: ${step} passes the commit gate: ${g.message}`);
}

caseBegin("kept-research-review-security", "hooks/workflow-mark/reset-handler/prior-steps.js");
test("research and review_security skipped: RESET_FROM_docs keeps them; commit gate and next-step read them as settled", () => {
  keptRow("kept-research", ["research", "review_security"], "push_branch", "docs");
});
caseEnd();

caseBegin("kept-review-docs-cleanup", "hooks/workflow-mark/reset-handler/prior-steps.js");
test("review_docs and cleanup skipped: RESET_FROM_pre_final_report_gate keeps them; commit gate and next-step settled", () => {
  keptRow("kept-docs", ["review_docs", "cleanup"], "final_report", "pre_final_report_gate");
});
caseEnd();

caseBegin("kept-write-review-tests", "hooks/workflow-mark/reset-handler/prior-steps.js");
test("write_tests and review_tests skipped outside BUGFIX: RESET_FROM_run_tests keeps them; settled", () => {
  keptRow("kept-tests", ["write_tests", "review_tests"], "docs", "run_tests");
});
caseEnd();

caseBegin("run-tests-docs-only", "hooks/workflow-gate/commit-gate-steps.js");
test("run_tests skipped: kept by the reset; the commit gate passes it only while the staged set is docs-only", () => {
  const sid = skipSession("rt", ["run_tests"], "docs");
  expectKept(sid, "review_security", ["run_tests"], OFF, "run_tests");
  assert.ok(!gate(sid, true).incomplete.includes("run_tests"), "docs-only: passes");
  const g = gate(sid, false);
  assert.ok(g.incomplete.includes("run_tests"), `not docs-only: blocks: ${g.message}`);
  assert.match(g.message, /RESET_FROM_run_tests/, "the block points at the reset that re-runs the tests");
});
caseEnd();

caseBegin("bugfix-not-skippable-refused", "hooks/workflow-mark/reset-handler/prior-steps.js");
test("BUGFIX: a skipped write_tests / review_tests is outside the skippable set; the reset is refused by name", () => {
  const branch = { kind: "worktree", transition: "entered", git_branch: "fix/3038-fixture", cwd: E.REPO, worktree_path: E.REPO,
    path_source: "tool_input", provenance: "observed", origin: "fixture-3038" };
  const { isBugfixSession } = F.mod("hooks/workflow-state/is-bugfix-session.js");
  for (const step of ["write_tests", "review_tests"]) {
    const sid = skipSession(`bug-${step}`, [step], "docs", [branch]);
    assert.strictEqual(isBugfixSession({ sessionId: sid }), true, "precondition: a BUGFIX session");
    const text = T.expectRefused(sid, "run_tests", OFF, step);
    assert.match(text, new RegExp(`prior-step-not-skippable: ${step}`), text);
    assert.match(text, new RegExp(`RESET_FROM_${step}`), text);
    assert.strictEqual(X.statusOf(sid, step), "skipped", `${step}: not promoted to complete`);
  }
});
caseEnd();

caseBegin("trusted-gated-skip-kept", "hooks/workflow-mark/reset-handler.js");
test("outline / detail with a trusted skip: kept skipped; the commit gate and next-step read them as settled", () => {
  const sid = T.seed("trusted", T.events3027());
  expectKept(sid, "review_security", ["outline", "detail"], {}, "trusted");
  const g = gate(sid, false);
  for (const step of ["outline", "detail"]) assert.ok(!g.incomplete.includes(step), `${step}: ${g.message}`);
});
caseEnd();

caseBegin("untrusted-gated-skip-refused", "hooks/workflow-mark/reset-handler.js");
test("outline / detail with an untrusted skip: the reset is refused and nothing is promoted", () => {
  const sid = T.seed("untrusted", T.events3027({ verdicts: [] }));
  const text = T.expectRefused(sid, "review_security", {}, "untrusted");
  assert.match(text, /detail/, text);
  assert.match(text, /RESET_FROM_detail/, text);
  assert.strictEqual(X.statusOf(sid, "detail"), "skipped");
});
caseEnd();
