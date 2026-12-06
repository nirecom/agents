#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/trusted-skip.js, hooks/workflow-mark/reset-handler.js, hooks/workflow-mark/reset-handler/prior-steps.js
// Tags: TL2, reset-from, trusted-skip, confirm-flag, step-reentry, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// #3038 path 1 (detail S1-1..S1-5): a prior gated step whose skip has a trusted ground (recorded verdict,
// declared clarify_intent skip, or a confirm verdict before the first later progress) passes the
// RESET_FROM prior-gate check and stays skipped; an untrusted one is refused with only the exits that
// really hold. PM condition 1: the clarify_intent ground cannot be produced without the user's ask.
// TL3 gap: the real ask dialog of WORKFLOW_CLARIFY_INTENT_NOT_NEEDED is checked only as a settings.json row.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const T = require("./feature-3038-trusted-skip/fixture");
const { X, F, E } = T;
after(() => { E.cleanup(); restore(); });

const CUR = "review_security";
const statusOf = X.statusOf;

caseBegin("issue-3027-fixture-passes", "hooks/workflow-mark/reset-handler.js");
test("#3027 stream: RESET_FROM_review_security applies, outline and detail stay raw skipped", () => {
  const sid = T.seed("i3027", T.events3027());
  T.expectApplied(sid, CUR, {}, "#3027");
  assert.strictEqual(statusOf(sid, "outline"), "skipped", "outline keeps its skip");
  assert.strictEqual(statusOf(sid, "detail"), "skipped", "detail keeps its skip");
  const last = T.resets(sid).pop();
  const after = X.events(sid).filter((e) => e.seq > last.seq);
  assert.ok(!after.some((e) => e.kind === "step_status" && ["outline", "detail"].includes(e.step)), "no status written for a trusted skip");
});
caseEnd();

caseBegin("trusted-skip-kinds", "hooks/workflow-state/trusted-skip.js");
test("isTrustedSkip names the ground of each #3027 skip", () => {
  const sid = T.seed("kinds", T.events3027());
  assert.deepStrictEqual(pick(T.isTrustedSkip(sid, "outline")), { trusted: true, kind: "recorded-verdict" });
  assert.deepStrictEqual(pick(T.isTrustedSkip(sid, "detail")), { trusted: true, kind: "confirmed-speculative" });
  assert.strictEqual(T.isTrustedSkip(sid, "clarify_intent").trusted, false, "a complete step is not a trusted skip");
});
caseEnd();
function pick(r) { return { trusted: r.trusted, kind: r.kind }; }

caseBegin("reskip-path", "hooks/workflow-mark/reset-handler.js");
test("skip+confirm -> progress -> RESET_FROM_detail -> skip+confirm again before progress -> RESET_FROM_review_security applies", () => {
  const ev = F.completeRange("workflow_init", "detail");
  ev.push(F.st("detail", "skipped", "mark-step"), F.note("detail", "skip_reason", "speculative skip"), T.verdict("detail", "confirm"));
  ev.push(...F.completeRange("branching_complete", "write_tests"));
  const sid = T.seed("reskip", ev);
  T.expectApplied(sid, "detail", {}, "RESET_FROM_detail");
  F.append(sid, [F.st("detail", "skipped", "mark-step"), F.note("detail", "skip_reason", "speculative skip again"), T.verdict("detail", "confirm")]);
  F.append(sid, F.completeRange("branching_complete", CUR));
  assert.strictEqual(T.isTrustedSkip(sid, "detail").trusted, true, "the new skip has its own confirm");
  T.expectApplied(sid, CUR, {}, "RESET_FROM_review_security after the re-skip");
  assert.strictEqual(statusOf(sid, "detail"), "skipped");
});
caseEnd();

caseBegin("late-verdict-refused", "hooks/workflow-mark/reset-handler.js");
test("#3027 with the confirm after branching_complete: refused, detail is not trusted", () => {
  const sid = T.seed("late", T.events3027({ lateConfirm: true }));
  assert.strictEqual(T.isTrustedSkip(sid, "detail").trusted, false);
  const text = T.expectRefused(sid, CUR, {}, "late confirm");
  assert.match(text, /detail/, text);
});
caseEnd();

caseBegin("missing-or-bad-verdict-refused", "hooks/workflow-mark/reset-handler.js");
test("no verdict, only pending, confirm then veto: each refused", () => {
  for (const [label, verdicts] of [["no verdict", []], ["pending only", ["pending"]], ["confirm then veto", ["confirm", "veto"]]]) {
    const sid = T.seed("badv", T.events3027({ verdicts }));
    assert.strictEqual(T.isTrustedSkip(sid, "detail").trusted, false, label);
    T.expectRefused(sid, CUR, {}, label);
  }
});
caseEnd();

caseBegin("refusal-exits", "hooks/workflow-mark/reset-handler.js");
test("PM 1: the refusal names only exits that hold (WORKFLOW_CONFIRM_DETAIL only with detail.md)", () => {
  const sid = T.seed("exits", T.events3027({ verdicts: [] }));
  let text = T.expectRefused(sid, CUR, {}, "no detail.md");
  assert.match(text, /CONFIRM_DETAIL=off/, text);
  assert.match(text, /RESET_FROM_detail/, text);
  assert.doesNotMatch(text, /WORKFLOW_CONFIRM_DETAIL/, "no artifact, so the confirm sentinel is no exit");
  T.writePlan(sid, "detail");
  text = T.expectRefused(sid, CUR, {}, "with detail.md");
  assert.match(text, /WORKFLOW_CONFIRM_DETAIL/, text);
  assert.match(text, /RESET_FROM_detail/, text);
});
test("untrustedSkipExits returns the same exits", () => {
  const exits = T.trustedSkip().untrustedSkipExits;
  assert.strictEqual(typeof exits, "function", "trusted-skip.js does not export untrustedSkipExits()");
  const sid = T.seed("exits-u", T.events3027({ verdicts: [] }));
  const join = () => [].concat(exits(sid, "detail", F.read(sid))).join("\n");
  assert.match(join(), /RESET_FROM_detail/);
  assert.match(join(), /CONFIRM_DETAIL=off/);
  assert.doesNotMatch(join(), /WORKFLOW_CONFIRM_DETAIL/);
  T.writePlan(sid, "detail");
  assert.match(join(), /WORKFLOW_CONFIRM_DETAIL/);
});
caseEnd();

caseBegin("two-consecutive-resets", "hooks/workflow-mark/reset-handler.js");
test("PM 2: a second RESET_FROM_review_security also applies; the first batch is not progress", () => {
  const sid = T.seed("twice", T.events3027());
  T.expectApplied(sid, CUR, {}, "first reset");
  T.expectApplied(sid, CUR, {}, "second reset");
  assert.strictEqual(T.isTrustedSkip(sid, "outline").trusted, true, "outline still trusted");
  assert.strictEqual(T.isTrustedSkip(sid, "detail").trusted, true, "detail still trusted");
});
caseEnd();

// clarifySession(origin, reason) — clarify_intent skipped with origin and an optional skip_reason; later steps complete.
function clarifySession(tag, origin, reason) {
  const ev = F.completeRange("workflow_init", "clarify_intent");
  ev.push(F.st("clarify_intent", "skipped", origin));
  if (reason !== undefined) ev.push(F.note("clarify_intent", "skip_reason", reason));
  ev.push(...F.completeRange("research", CUR));
  return T.seed(tag, ev);
}

caseBegin("clarify-intent-declared", "hooks/workflow-mark/reset-handler.js");
test("clarify_intent: a mark-step skip with a valid reason passes and stays skipped", () => {
  const sid = clarifySession("ci-ok", "mark-step", T.DECLARED);
  assert.deepStrictEqual(pick(T.isTrustedSkip(sid, "clarify_intent")), { trusted: true, kind: "clarify-declared" });
  T.expectApplied(sid, CUR, {}, "declared clarify skip");
  assert.strictEqual(statusOf(sid, "clarify_intent"), "skipped");
});
test("clarify_intent: another origin or an invalid reason is refused with RESET_FROM_clarify_intent and no off waiver", () => {
  for (const [label, origin, reason] of [["origin not mark-step", "next-step-recorded-verdict-skip", T.DECLARED], ["invalid reason", "mark-step", "ab"]]) {
    const sid = clarifySession("ci-bad", origin, reason);
    assert.strictEqual(T.isTrustedSkip(sid, "clarify_intent").trusted, false, label);
    let text = T.expectRefused(sid, CUR, {}, label);
    assert.match(text, /RESET_FROM_clarify_intent/, `${label}: ${text}`);
    assert.doesNotMatch(text, /CONFIRM_INTENT=off/, `${label}: no off waiver`);
    assert.doesNotMatch(text, /WORKFLOW_CONFIRM_INTENT/, `${label}: no intent.md`);
    T.writePlan(sid, "intent");
    text = T.expectRefused(sid, CUR, {}, `${label} with intent.md`);
    assert.match(text, /WORKFLOW_CONFIRM_INTENT/, `${label}: ${text}`);
  }
});
test("clarify_intent: a skip the real WORKFLOW_CLARIFY_INTENT_NOT_NEEDED handler records passes a later reset", () => {
  const sid = T.seed("ci-real", F.completeRange("workflow_init", "clarify_intent"));
  X.runHandler(E, "hooks/workflow-mark/not-needed-handlers.js", sid, `echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: ${T.DECLARED}>>"`);
  const sk = X.ofKind(sid, "step_status", "clarify_intent").filter((e) => e.status === "skipped");
  assert.ok(sk.length > 0, "the declareSkip path writes the skip");
  assert.ok(X.ofKind(sid, "step_annotation", "clarify_intent").some((e) => e.key === "skip_reason"), "the declareSkip path writes the skip_reason");
  F.append(sid, F.completeRange("research", CUR));
  assert.deepStrictEqual(pick(T.isTrustedSkip(sid, "clarify_intent")), { trusted: true, kind: "clarify-declared" });
  T.expectApplied(sid, CUR, {}, "handler-declared clarify skip");
  assert.strictEqual(statusOf(sid, "clarify_intent"), "skipped");
});
caseEnd();

caseBegin("pm1-no-ground-without-ask", "hooks/workflow-state/trusted-skip.js");
test("PM 1: next-step --advance cannot skip clarify_intent", () => {
  const sid = T.seed("adv", F.completeRange("workflow_init", "clarify_intent"));
  F.writeIntent(sid);
  const r = X.runNextStep(E, sid, T.CFG_ON, ["--advance", "--step", "clarify_intent", "--skipped", "--skip-reason", T.DECLARED]);
  assert.strictEqual(r.status, 3, `advance must be refused by checkSkipAllowance: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /clarify_intent skip refused/, r.stderr);
  assert.ok(!X.ofKind(sid, "step_status", "clarify_intent").some((e) => e.status === "skipped"), "no skipped written");
});
test("PM 1: MARK_STEP_clarify_intent_skipped writes a skip without a reason, which is not trusted", () => {
  const sid = T.seed("mark", F.completeRange("workflow_init", "clarify_intent"));
  X.runHandler(E, "hooks/workflow-mark/mark-step-handler.js", sid, 'echo "<<WORKFLOW_MARK_STEP_clarify_intent_skipped>>"');
  const sk = X.ofKind(sid, "step_status", "clarify_intent").filter((e) => e.status === "skipped");
  assert.ok(sk.length > 0, "the MARK_STEP door writes the skip (the event shape under test)");
  assert.strictEqual(sk[sk.length - 1].origin, "mark-step");
  assert.ok(!X.ofKind(sid, "step_annotation", "clarify_intent").some((e) => e.key === "skip_reason"), "no skip_reason");
  F.append(sid, F.completeRange("research", CUR));
  assert.strictEqual(T.isTrustedSkip(sid, "clarify_intent").trusted, false);
  T.expectRefused(sid, CUR, {}, "MARK_STEP skip");
});
test("PM 1: a skip_reason only before the latest skip is no ground", () => {
  const ev = F.completeRange("workflow_init", "clarify_intent");
  ev.push(F.st("clarify_intent", "skipped", "mark-step"), F.note("clarify_intent", "skip_reason", T.DECLARED));
  ev.push(F.st("clarify_intent", "pending", "reset-sentinel"), F.st("clarify_intent", "skipped", "mark-step"));
  ev.push(...F.completeRange("research", CUR));
  const sid = T.seed("stale", ev);
  assert.strictEqual(T.isTrustedSkip(sid, "clarify_intent").trusted, false);
});
test("PM 1: WORKFLOW_CLARIFY_INTENT_NOT_NEEDED is in permissions.ask and not in permissions.allow", () => {
  const s = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const has = (list) => (list || []).some((r) => /CLARIFY_INTENT_NOT_NEEDED/.test(r));
  assert.ok(has(s.permissions.ask), "ask row present");
  assert.ok(!has(s.permissions.allow), "no allow row");
});
caseEnd();

caseBegin("table-skip-refused", "hooks/workflow-mark/reset-handler.js");
test("wf-meta detail (table-skip, no detail.md): refused with CONFIRM_DETAIL=off and RESET_FROM_detail", () => {
  const sid = T.seed("meta", F.completeRange("workflow_init", "detail"), { deliverable_type: "wf-meta" });
  const text = T.expectRefused(sid, "branching_complete", {}, "table-skip");
  assert.match(text, /CONFIRM_DETAIL=off/, text);
  assert.match(text, /RESET_FROM_detail/, text);
  assert.doesNotMatch(text, /WORKFLOW_CONFIRM_DETAIL/, text);
});
caseEnd();

caseBegin("regression-2709-unapproved-complete", "hooks/workflow-mark/reset-handler.js");
test("#2709: an unapproved complete outline is still refused", () => {
  const sid = T.seed("r2709", F.completeRange("workflow_init", CUR, { unapproved: ["outline"] }));
  const text = T.expectRefused(sid, CUR, {}, "#2709");
  assert.match(text, /outline has no verified approval/, text);
});
caseEnd();
