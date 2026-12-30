// Tests: bin/workflow/lib/next-step/plan-impact.js, bin/workflow/lib/next-step/verdict.js, bin/workflow/lib/next-step/approval-reason.js, bin/workflow/lib/next-step/note-lines.js, bin/workflow/lib/next-step/steps.js, bin/workflow/lib/plan-impact/plan-diff.js
// Tags: layer:TL2, scope:issue-specific, workflow, plan-impact, next-step
"use strict";
// #2929: what next-step answers from the first changed plan until the group closes.
// TL3 gap (what this test does NOT catch):
// - a live session following the hint: starting the judge, performing the reset, fixing the plan
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const P = require("../hooks/feature-2929-plan-impact/fixture");
const { recordGlossaryCheck } = require("../lib/glossary-check-record");

const { F, E } = P;
after(() => { E.cleanup(); restore(); });

// A feature branch whose only commit adds a test: the evidence that completes write_tests today.
P.git(E.REPO, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
P.git(E.REPO, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
P.git(E.REPO, ["checkout", "-q", "-b", "feature/fixture"]);
fs.mkdirSync(path.join(E.REPO, "tests"));
fs.writeFileSync(path.join(E.REPO, "tests", "a.js"), "1;\n");
P.git(E.REPO, ["add", "tests/a.js"]);
P.git(E.REPO, ["commit", "-q", "-m", "add a test"]);

const JUDGE = "skills/_shared/plan-impact-judgment.md";
const edit = (sid, step) => { P.writePlan(sid, step, `${step} draft, not confirmed`); return sid; };
const hintOf = (r) => r.kv.NEXT_HINT || "";
const show = (r) => `status=${r.status}\n${r.stdout.slice(0, 900)}\n${r.stderr.slice(0, 300)}`;
const EXPECT = {
  judge(r) {
    assert.strictEqual(r.kv.ACTION, "invoke", show(r));
    assert.ok(hintOf(r).includes(JUDGE), `no judgement is asked for: ${show(r)}`);
    assert.strictEqual(r.kv.NEXT_SKILL, "", show(r));
  },
  reset(r, to) {
    assert.strictEqual(r.kv.ACTION, "invoke", show(r));
    assert.ok(hintOf(r).includes(`WORKFLOW_RESET_FROM_${to}`), `no reset to ${to}: ${show(r)}`);
  },
  // skill — the step the ordinary walk names; no judgement and no reset may be mixed in.
  skill(r, name) {
    assert.strictEqual(r.kv.ACTION, "invoke", show(r));
    assert.strictEqual(r.kv.NEXT_SKILL, name, show(r));
    assert.ok(!hintOf(r).includes(JUDGE) && !hintOf(r).includes("WORKFLOW_RESET_FROM_"), show(r));
  },
};
const next = (sid, opts) => P.runNext(sid, opts);

caseBegin("group-timing-table", "bin/workflow/lib/next-step/plan-impact.js");
test("only the intent was confirmed again: judged at once", () => EXPECT.judge(next(P.due("a"))));
test("another plan is edited too: its completion first, then one judgement", () => {
  const sid = edit(P.due("b"), "detail");
  EXPECT.skill(next(sid), "make-detail-plan");
  P.confirm(sid, "detail");
  EXPECT.judge(next(sid));
});
test("a plan changed while the judge runs: completed again first, then judged again", () => {
  const sid = P.due("c");
  EXPECT.judge(next(sid));
  edit(sid, "outline");
  EXPECT.skill(next(sid), "make-outline-plan");
  P.confirm(sid, "outline");
  EXPECT.judge(next(sid));
});
test("a plan changed after the return with work done downstream: reset, no second judgement", () => {
  const sid = P.returned("d", "detail");
  P.confirm(sid, "detail");
  P.complete(sid, "branching_complete", "write_tests");
  P.confirm(sid, "clarify_intent", "intent v3");
  const r = next(sid);
  EXPECT.reset(r, "outline");
  assert.ok(!r.stdout.includes(JUDGE), show(r));
});
test("a plan changed after the group closed: a new judgement", () => {
  const sid = P.returned("e", "write_code");
  P.complete(sid, "write_code");
  EXPECT.skill(next(sid), "run-tests");
  P.confirm(sid, "detail", "detail v2");
  EXPECT.judge(next(sid));
});
test("a return awaits its reset", () => EXPECT.reset(next(P.returning("f", "write_tests")), "write_tests"));
test("nothing changed: the ordinary walk", () => EXPECT.skill(next(P.planned("g")), "review-tests"));
caseEnd();

caseBegin("draft-after-reset", "bin/workflow/lib/next-step/verdict.js");
for (const [name, edited] of [["an edited detail draft is finished before judging", true], ["an unedited detail does not delay judging", false]]) {
  test(`after a reset to detail, ${name}`, () => {
    const sid = P.planned("p");
    P.reset(sid, "detail");
    if (edited) edit(sid, "detail");
    P.confirm(sid, "clarify_intent", "intent v2");
    if (edited) EXPECT.skill(next(sid), "make-detail-plan");
    else EXPECT.judge(next(sid));
  });
}
test("a wf-meta session is never judged and goes on as before the change", () => {
  const sid = P.planned("m", { at: "detail" });
  F.setTop(sid, { deliverable_type: "wf-meta" });
  const before = next(sid);
  P.confirm(sid, "clarify_intent", "intent v2");
  assert.strictEqual(P.stateOf(sid).state, "due", "precondition: the same stream is judged in another session type");
  const r = next(sid);
  assert.deepStrictEqual([r.status, r.kv.ACTION], [0, "invoke"], show(r));
  assert.deepStrictEqual(r.kv, before.kv, show(r));
  assert.ok(!r.stdout.includes(JUDGE), show(r));
});
test("a broken base snapshot is still judged", () => {
  const sid = P.planned("m");
  const base = P.snapshotPath(sid, "clarify_intent");
  P.confirm(sid, "clarify_intent", "intent v2");
  fs.rmSync(base);
  EXPECT.judge(next(sid));
});
caseEnd();

caseBegin("completion-again", "bin/workflow/lib/next-step/approval-reason.js");
for (const [step, skill, cfg] of [
  ["outline", "make-outline-plan", null],
  ["detail", "make-detail-plan", null],
  ["detail", "make-detail-plan", { CONFIRM_DETAIL: "on" }],
]) {
  test(`an edited ${step} with later steps complete, ${cfg ? "CONFIRM on" : "CONFIRM off"}: complete it again, no abort`, () => {
    const r = next(edit(P.planned("v"), step), { cfg: cfg ? E.cfg(cfg) : undefined });
    EXPECT.skill(r, skill);
    assert.ok(hintOf(r).includes(step), show(r));
    assert.doesNotMatch(r.stdout, /inconsistent|WORKFLOW_OFF/, show(r));
  });
}
test("a confirmed plan whose file is gone stops there, not at a later step", () => {
  const sid = P.planned("v");
  fs.rmSync(P.planPath(sid, "outline"));
  const r = next(sid);
  assert.strictEqual(r.status, 0, show(r));
  assert.ok(r.kv.ACTION === "blocked" || (r.kv.ACTION === "invoke" && r.kv.NEXT_SKILL === "make-outline-plan"), show(r));
  assert.ok(r.stdout.includes("outline"), show(r));
});
test("CONFIRM off: advance completes the edited detail again, and the judgement follows", () => {
  const sid = edit(P.planned("v"), "detail");
  const r = next(sid, { extra: ["--advance", "--step", "detail", "--complete"] });
  assert.strictEqual(r.status, 0, show(r));
  assert.deepStrictEqual(P.confirmsOf(sid, "detail").slice(1).map((e) => e.artifact_sha256), [P.shaNow(sid, "detail")], "the new version was not confirmed");
  EXPECT.judge(next(sid));
});
test("CONFIRM off: a reset detail is not complete just because its file exists", () => {
  const sid = P.planned("v");
  P.reset(sid, "detail");
  const g = P.inConfig(null, () => recordGlossaryCheck(sid, "detail", E.REPO));
  assert.strictEqual(g.code, 0, `fixture: ${g.out}${g.err}`);
  EXPECT.skill(next(sid), "make-detail-plan");
});
test("a returned write_tests waits for its own completion, not for a committed test", () => {
  const sid = P.returned("v", "write_tests");
  EXPECT.skill(next(sid), "write-tests");
  const r = next(sid, { extra: ["--advance", "--step", "write_tests", "--complete"] });
  assert.strictEqual(r.status, 0, show(r));
  EXPECT.skill(next(sid), "review-tests");
});
caseEnd();

const FIXES = [
  { step: "outline", path: "outline plan", what: "OUTLINE-FIX" },
  { step: "write_tests", path: "tests/a.js", what: "TESTS-FIX" },
];
// notesOf(r) — the lines next-step prints beside its four contract lines; a run that failed has none.
const notesOf = (r) => {
  assert.deepStrictEqual([r.status, r.kv.ACTION], [0, "invoke"], show(r));
  return r.stdout.split(/\r?\n/).filter((l) => !/^(ACTION|NEXT_SKILL|NEXT_HINT|REASON)=/.test(l)).join("\n");
};
// diffText(sid, r) — the diff file named in the notes, read back.
function diffText(sid, r) {
  const dir = F.fwd(P.controlDir(sid)).toLowerCase();
  const named = fs.readdirSync(P.controlDir(sid)).filter((f) => !f.startsWith("plan-confirmed-"))
    .filter((f) => F.fwd(notesOf(r)).toLowerCase().includes(`${dir}/${f}`.toLowerCase()));
  assert.strictEqual(named.length, 1, `the notes name no one diff file: ${show(r)}`);
  return fs.readFileSync(path.join(P.controlDir(sid), named[0]), "utf8");
}

caseBegin("fix-handover", "bin/workflow/lib/next-step/note-lines.js");
test("an agent fix is shown at its own step only", () => {
  const sid = P.returned("h", "outline", "agent", { verdict: { fixes: FIXES } });
  const seen = { outline: notesOf(next(sid)) };
  P.confirm(sid, "outline");
  seen.detail = notesOf(next(sid));
  P.confirm(sid, "detail");
  P.complete(sid, "branching_complete");
  seen.write_tests = notesOf(next(sid));
  const shown = Object.entries(seen).map(([s, t]) => [s, t.includes("OUTLINE-FIX"), t.includes("TESTS-FIX")]);
  assert.deepStrictEqual(shown, [["outline", true, false], ["detail", false, false], ["write_tests", false, true]]);
});
test("a user reason is shown at every step from the target on, until the group closes", () => {
  const sid = P.due("h");
  P.mark(sid, P.userCmd("detail", P.keyOf(sid), "USER-REASON"));
  assert.deepStrictEqual(P.verdictsOf(sid).map((v) => [v.by, v.return_step]), [["user", "detail"]], "the real sentinel was not recorded");
  P.reset(sid, "detail");
  const has = (name) => assert.ok(notesOf(next(sid)).includes("USER-REASON"), `not shown at ${name}`);
  has("detail");
  P.confirm(sid, "detail");
  has("branching_complete");
  P.complete(sid, "branching_complete");
  has("write_tests");
  P.complete(sid, "write_tests", "review_tests");
  has("write_code");
  P.complete(sid, "write_code");
  const closed = next(sid);
  EXPECT.skill(closed, "run-tests");
  assert.ok(!closed.stdout.includes("USER-REASON"), "still shown after the group closed");
});
test("the diff file follows each new confirmation", () => {
  const sid = P.returned("h", "detail");
  const first = diffText(sid, next(sid));
  assert.ok(first.includes("intent v1") && first.includes("intent v2"), first);
  for (const v of ["detail v2", "detail v3"]) {
    P.confirm(sid, "detail", v);
    const text = diffText(sid, next(sid));
    assert.ok(text.includes("detail v1") && text.includes(v), `the diff lacks ${v}: ${text}`);
    if (v === "detail v3") assert.ok(!text.includes("detail v2"), "the diff still holds the older version");
  }
});
test("when the diff cannot be made, the notes name the changed plan itself", () => {
  const sid = P.planned("h");
  const snap = P.snapshotPath(sid, "clarify_intent");
  P.confirm(sid, "clarify_intent", "intent v2");
  P.verdict(sid, "agent", "detail");
  P.reset(sid, "detail");
  fs.rmSync(snap);
  const notes = F.fwd(notesOf(next(sid)));
  const named = Object.keys(P.STAGE).filter((s) => notes.includes(F.fwd(P.planPath(sid, s))));
  assert.deepStrictEqual(named, ["clarify_intent"], notes);
});
caseEnd();

const broken = () => ({ preload: P.breakModule("hooks/workflow-state/plan-impact/fold.js") });
caseBegin("shared-module-error", "bin/workflow/lib/next-step/verdict.js");
// blockedWithExit(sid, r) — blocked, with the user sentinel filled with the current key; returns that key.
function blockedWithExit(sid, r) {
  assert.strictEqual(r.kv.ACTION, "blocked", show(r));
  assert.strictEqual(P.keyInText(hintOf(r)), P.keyOf(sid), show(r));
  assert.doesNotMatch(r.stdout, /WORKFLOW_OFF/, show(r));
  return P.keyInText(hintOf(r));
}
test("a broken shared module blocks with a retry, and the sentinel it shows lets the session go on while still broken", () => {
  const sid = P.due("x");
  const r = next(sid, broken());
  const key = blockedWithExit(sid, r);
  assert.ok(hintOf(r).includes("next-step"), show(r));
  P.userNone(sid, key, "judged by the user", broken());
  EXPECT.skill(next(sid, broken()), "review-tests");
});
test("with a broken shared module, a user none for an older confirmation -> blocked", () => {
  const sid = P.due("x");
  P.userNone(sid, P.keyOf(sid), "judged by the user");
  P.confirm(sid, "clarify_intent", "intent v3");
  blockedWithExit(sid, next(sid, broken()));
});
test("with a broken shared module, an agent none for the current key -> blocked", () => {
  const sid = P.due("x");
  P.verdict(sid, "agent", null, { key: P.keyOf(sid) });
  blockedWithExit(sid, next(sid, broken()));
});
caseEnd();

caseBegin("existing-worktree-hint", "bin/workflow/lib/next-step/steps.js");
test("without a recorded worktree the hint still offers /worktree-start", () => {
  const r = next(P.planned("t", { at: "branching_complete" }));
  assert.strictEqual(r.kv.REASON, "branching_complete", show(r));
  assert.ok(hintOf(r).includes("Run /worktree-start first"), show(r));
});
test("a recorded, existing worktree is named, and /worktree-start is not to be run", () => {
  const tree = path.join(E.BASE, "linked");
  P.git(E.REPO, ["worktree", "add", "-q", "-b", "feature/linked", tree]);
  const sid = P.planned("t", { at: "branching_complete" });
  F.setTop(sid, { session_worktree: tree });
  const r = next(sid);
  assert.strictEqual(r.kv.REASON, "branching_complete", show(r));
  assert.ok(F.fwd(hintOf(r)).includes(F.fwd(tree)), `the path is not named: ${show(r)}`);
  assert.ok(hintOf(r).includes("WORKFLOW_BRANCHING_COMPLETE"), show(r));
  assert.ok(!hintOf(r).includes("Run /worktree-start first"), show(r));
});
test("a recorded worktree that no longer exists is not named", () => {
  const sid = P.planned("t", { at: "branching_complete" });
  F.setTop(sid, { session_worktree: path.join(E.BASE, "gone") });
  const r = next(sid);
  assert.ok(hintOf(r).includes("Run /worktree-start first"), show(r));
  assert.ok(!F.fwd(hintOf(r)).includes("/gone"), show(r));
});
caseEnd();
