// Tests: hooks/workflow-state/plan-impact/evaluate.js, hooks/workflow-gate/plan-impact-checker.js, hooks/workflow-gate.js
// Tags: layer:TL2, scope:issue-specific, workflow, plan-impact, commit-gate
"use strict";
// #2929: what a session must do before its next commit, and the commit gate that enforces it.
// TL3 gap (what this test does NOT catch):
// - a live session running the operation the block message names
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.
// Assumed: evaluatePlanImpact(sessionId, state, opts) -> { answer, ... }.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const P = require("./feature-2929-plan-impact/fixture");
const { recordGlossaryCheck } = require("../lib/glossary-check-record");

const { X, F, E, S } = P;
after(() => { E.cleanup(); restore(); });

const STEP_SCAN = "workflow steps are not complete";
const DOCS = 'git commit -m "docs"';
const WIP = 'git -c workflow.wip=1 commit -m "wip"';
const edit = (sid, step) => { P.writePlan(sid, step, `${step} draft, not confirmed`); return sid; };
const meta = (sid) => { F.setTop(sid, { deliverable_type: "wf-meta" }); return sid; };
const committable = { at: "merge_to_main" };

// One staged docs file: with its glossary record, a session with every step done may commit it.
fs.mkdirSync(path.join(E.REPO, "docs"));
fs.writeFileSync(path.join(E.REPO, "docs", "a.md"), "fixture\n");
P.git(E.REPO, ["add", "docs/a.md"]);
// A case that expects a block needs no record (slow to write): blocks() tells the step scan apart.
const recorded = new Set();
function gate(sid, command, opts) {
  if (!recorded.has(sid)) P.inConfig(null, () => recordGlossaryCheck(sid, "review_docs", E.REPO));
  recorded.add(sid);
  return P.runGate(sid, command, opts);
}
// Assumed: every message of the plan check names itself (plan-impact / PLAN_IMPACT).
function blocks(got, name) {
  assert.strictEqual(got.decision, "block", `${name}: not blocked`);
  assert.ok(!got.reason.includes(STEP_SCAN), `${name}: blocked by the step scan, not by the plan check: ${got.reason.slice(0, 300)}`);
  assert.match(got.reason, /plan[-_]impact/i, `${name}: not a block of the plan check`);
  assert.ok(!/WORKFLOW_OFF/.test(got.reason), `${name}: suggests turning the workflow off`);
}
// blocksWithExit — such a block that also shows the user sentinel with the current key.
const blocksWithExit = (sid, got, name) => {
  blocks(got, name);
  assert.strictEqual(P.keyInText(got.reason), P.keyOf(sid), `${name}: another key is shown`);
};
const passes = (got, name) => assert.strictEqual(got.decision, "approve", `${name}: ${got.reason.slice(0, 400)}`);

function unapproved(tag) {
  const sid = P.planned(tag, { at: "clarify_intent" });
  P.writePlan(sid, "clarify_intent", "intent v1");
  P.batch(sid, [F.st("clarify_intent", "complete"), S.confirmed("clarify_intent", P.shaNow(sid, "clarify_intent"))]);
  return sid;
}
function pendingDraft(tag, edited) {
  const sid = P.planned(tag);
  P.reset(sid, "detail");
  if (edited) edit(sid, "detail");
  P.confirm(sid, "clarify_intent", "intent v2");
  return sid;
}

const ANSWERS = [
  { name: "nothing changed", make: () => P.planned("e"), want: "clear" },
  { name: "a changed plan is confirmed", make: () => P.due("e"), want: "judge" },
  { name: "a return awaits its reset", make: () => P.returning("e", "detail"), want: "reset" },
  { name: "the return was performed", make: () => P.returned("e", "detail"), want: "clear" },
  { name: "a plan is edited, not confirmed", make: () => edit(P.planned("e"), "detail"), want: "wait-plan" },
  { name: "due with another plan edited", make: () => edit(P.due("e"), "outline"), want: "wait-plan" },
  { name: "a confirmed plan file is gone", make: () => { const s = P.planned("e"); fs.rmSync(P.planPath(s, "outline")); return s; }, want: "wait-plan" },
  { name: "a complete plan has no approval", make: () => unapproved("e"), want: "wait-plan" },
  { name: "a pending plan holds an edited draft", make: () => pendingDraft("e", true), want: "wait-plan" },
  { name: "a pending plan holds the confirmed text", make: () => pendingDraft("e", false), want: "judge" },
  { name: "reset_to outranks an edit at or after it", make: () => edit(P.returning("e", "outline"), "detail"), want: "reset" },
  { name: "reset_to outranks an edit of that very plan", make: () => edit(P.returning("e", "detail"), "detail"), want: "reset" },
  { name: "an edit before reset_to still waits", make: () => edit(P.returning("e", "detail"), "outline"), want: "wait-plan" },
  { name: "a never confirmed plan is edited", make: () => edit(P.planned("e", { unconfirmed: true }), "detail"), want: "clear" },
  { name: "a wf-meta session", make: () => meta(P.due("e")), want: "clear" },
  { name: "a delivered session", make: () => { const s = P.due("e", { at: "merge_to_main" }); P.complete(s, "merge_to_main"); return s; }, want: "clear" },
];

caseBegin("evaluate-first-match", "hooks/workflow-state/plan-impact/evaluate.js");
for (const c of ANSWERS) {
  test(`evaluate: ${c.name} -> ${c.want}`, () => {
    const sid = c.make();
    const evaluate = F.need("hooks/workflow-state/plan-impact/evaluate.js", "evaluatePlanImpact");
    const got = P.inConfig(null, () => evaluate(sid, F.read(sid), { repoDir: E.REPO }));
    assert.strictEqual(got.answer, c.want, `${c.name}: ${JSON.stringify(got)}`);
  });
}
caseEnd();

// The baseline each block below is compared with.
caseBegin("clear-passes", "hooks/workflow-gate.js");
for (const [name, make, command] of [
  ["idle, docs-only", () => P.planned("c", committable), DOCS],
  ["idle, WIP", () => P.planned("c"), WIP],
  ["returned, WIP", () => P.returned("c", "detail"), WIP],
  ["wf-meta with a changed intent, docs-only", () => meta(P.due("c", committable)), DOCS],
  ["a delivered session, docs-only", () => { const s = P.due("c", committable); P.complete(s, "merge_to_main"); return s; }, DOCS],
]) {
  test(`gate passes: ${name}`, () => passes(gate(make(), command), name));
}
caseEnd();

// Each answer with the operation its message must name; every one blocks both commit kinds.
const BLOCKED = [
  { answer: "wait-plan", make: () => edit(P.planned("b", committable), "detail"), has: ["detail"], lacks: ["USER_VERDICT", "WORKFLOW_RESET_FROM_"] },
  { answer: "judge", make: () => P.due("b", committable), has: ["plan-impact"], lacks: ["WORKFLOW_RESET_FROM_"], user: true },
  { answer: "reset", make: () => P.returning("b", "outline", "agent", committable), has: ["WORKFLOW_RESET_FROM_outline"], lacks: [], user: true },
];
caseBegin("blocked-answers", "hooks/workflow-gate/plan-impact-checker.js");
for (const c of BLOCKED) {
  for (const [kind, command] of [["docs-only", DOCS], ["WIP", WIP]]) {
    test(`gate blocks ${c.answer}, ${kind}`, () => {
      const sid = c.make();
      const got = P.runGate(sid, command);
      blocks(got, c.answer);
      for (const t of c.has) assert.ok(got.reason.includes(t), `${c.answer}: message lacks ${t}: ${got.reason}`);
      for (const t of c.lacks) assert.ok(!got.reason.includes(t), `${c.answer}: message has ${t}: ${got.reason}`);
      if (c.user) blocksWithExit(sid, got, c.answer);
    });
  }
}
// The same session commits code before the change, so only the plan check can be what stops it after.
test("gate blocks staged code from the change until the user's none", () => {
  fs.mkdirSync(path.join(E.REPO, "src"), { recursive: true });
  fs.writeFileSync(path.join(E.REPO, "src", "code.js"), "1;\n");
  P.git(E.REPO, ["add", "src/code.js"]);
  try {
    const sid = P.planned("b", committable);
    P.complete(sid, "cleanup");
    for (const step of ["review_tests", "review_security", "review_docs"]) P.inConfig(null, () => recordGlossaryCheck(sid, step, E.REPO));
    const M = F.mod("hooks/workflow-gate/review-tests-evidence");
    const m = M.computeReviewScopeManifest(E.REPO, { sessionId: sid });
    const review = `echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${M.fingerprintOfManifest(m.files, m.detail)}>>"`;
    assert.deepStrictEqual(X.runHandler(E, "hooks/workflow-mark/review-tests-handler.js", sid, review).unapplied, []);
    const each = (check) => { for (const c of [DOCS, WIP]) check(P.runGate(sid, c), c); };
    each((got, c) => passes(got, `before the change: ${c}`));
    P.confirm(sid, "clarify_intent", "intent v2");
    each((got, c) => blocksWithExit(sid, got, c));
    P.userNone(sid, P.keyOf(sid), "the code needs no change");
    each((got, c) => passes(got, `after the user none: ${c}`));
  } finally {
    P.git(E.REPO, ["rm", "-q", "--cached", "src/code.js"]);
  }
});
caseEnd();

caseBegin("migration", "hooks/workflow-gate/plan-impact-checker.js");
test("a session with no confirmation passes after its first change and is judged after the next", () => {
  const sid = P.planned("m", Object.assign({ unconfirmed: true }, committable));
  passes(gate(sid, DOCS), "before any change");
  P.confirm(sid, "clarify_intent", "intent v2");
  passes(gate(sid, DOCS), "after the first change");
  P.confirm(sid, "clarify_intent", "intent v3");
  blocksWithExit(sid, gate(sid, DOCS), "after the second change");
});
caseEnd();

caseBegin("snapshot-damage", "hooks/workflow-gate/plan-impact-checker.js");
for (const [name, damage] of [
  ["missing", (p) => fs.rmSync(p)],
  ["broken", (p) => fs.writeFileSync(p, "other content\n")],
]) {
  test(`a ${name} base snapshot still blocks, and the user verdict lets it out`, () => {
    const sid = P.planned("s", committable);
    const base = P.snapshotPath(sid, "clarify_intent");
    P.confirm(sid, "clarify_intent", "intent v2");
    damage(base);
    const got = gate(sid, DOCS);
    blocksWithExit(sid, got, name);
    P.userNone(sid, P.keyInText(got.reason), "judged by the user");
    passes(gate(sid, DOCS), "after the user none, still damaged");
  });
}
caseEnd();

const broken = () => ({ preload: P.breakModule("hooks/workflow-state/plan-impact/fold.js") });
caseBegin("shared-module-error", "hooks/workflow-state/plan-impact/evaluate.js");
test("a broken shared module blocks with a retry, and the sentinel it shows lets the user out while still broken", () => {
  const sid = P.due("x", committable);
  const got = gate(sid, DOCS, broken());
  blocksWithExit(sid, got, "error");
  assert.ok(got.reason.includes("next-step"), `no retry guidance: ${got.reason}`);
  P.userNone(sid, P.keyInText(got.reason), "judged by the user", broken());
  passes(gate(sid, DOCS, broken()), "after the user none");
});
test("with a broken shared module, a user none for an older confirmation -> block", () => {
  const sid = P.due("x", committable);
  P.userNone(sid, P.keyOf(sid), "judged by the user");
  P.confirm(sid, "clarify_intent", "intent v3");
  blocksWithExit(sid, P.runGate(sid, DOCS, broken()), "old key");
});
test("with a broken shared module, an agent none for the current key -> block", () => {
  const sid = P.due("x", committable);
  P.verdict(sid, "agent", null, { key: P.keyOf(sid) });
  blocksWithExit(sid, P.runGate(sid, DOCS, broken()), "agent none");
});
test("a later user return withdraws the pass of an earlier none", () => {
  const sid = P.due("x", committable);
  P.verdict(sid, "user", null, { key: P.keyOf(sid) });
  P.verdict(sid, "user", "detail", { key: P.keyOf(sid) });
  blocksWithExit(sid, P.runGate(sid, DOCS, broken()), "none then return");
});
caseEnd();
