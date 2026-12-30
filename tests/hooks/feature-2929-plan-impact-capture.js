// Tests: hooks/workflow-state/plan-impact/confirm-capture.js, hooks/workflow-state/plan-impact/snapshot-store.js, hooks/workflow-state/plan-impact/version-check.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/effective-state.js, hooks/workflow-state/record-step-verdict.js, hooks/workflow-state/record-step-verdict/repeat.js, hooks/workflow-mark/review-tests-handler.js
// Tags: layer:TL2, scope:issue-specific, workflow, plan-impact, event-stream
"use strict";
// #2929: what a plan confirmation records, and which completions no longer hold on old evidence.
// TL3 gap (what this test does NOT catch):
// - a real approval dialog producing the approval event
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const P = require("./feature-2929-plan-impact/fixture");
const { recordGlossaryCheck } = require("../lib/glossary-check-record");

const { F, E, S, X } = P;
const home = process.cwd();
after(() => { process.chdir(home); E.cleanup(); restore(); });

const EVENTS = "hooks/workflow-state/state-io/events.js";
// append(sid, events) — the real writer, with every CONFIRM_* gate off.
const append = (sid, events, opts) => P.inConfig(null, () => F.need(EVENTS, "appendEvents")(sid, events, opts));
const done = (step) => F.st(step, "complete");
// gloss(sid, step) — the glossary record a step needs before it may leave pending.
const gloss = (sid, step) => {
  const r = P.inConfig(null, () => recordGlossaryCheck(sid, step, E.REPO));
  assert.strictEqual(r.code, 0, `fixture: no glossary record for ${step}: ${r.out}${r.err}`);
};
const shas = (sid, step) => P.confirmsOf(sid, step).map((e) => e.artifact_sha256);
const planning = (tag) => P.planned(tag, { at: "outline" });

// A feature branch whose only commit adds a test: the evidence that completes write_tests today.
P.git(E.REPO, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
P.git(E.REPO, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
P.git(E.REPO, ["checkout", "-q", "-b", "feature/fixture"]);
fs.mkdirSync(path.join(E.REPO, "tests"));
fs.writeFileSync(path.join(E.REPO, "tests", "a.js"), "1;\n");
P.git(E.REPO, ["add", "tests/a.js"]);
P.git(E.REPO, ["commit", "-q", "-m", "add a test"]);
process.chdir(E.REPO);

const effective = (sid, step, cfg) => P.inConfig(cfg, () => F.need("hooks/workflow-state/effective-state.js", "reconcileEffectiveState")(
  F.read(sid), sid, { repoDir: E.REPO, resolveAll: true })).steps[step].status;
const advance = (sid, step, cfg) => P.inConfig(cfg, () => F.need("hooks/workflow-state/record-step-verdict.js", "recordStepVerdict")(
  sid, step, "complete", { gate: "advance", repoDir: E.REPO }));

caseBegin("capture-on-completion", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("a completion records the confirmed content in its own batch", () => {
  const sid = planning("c");
  P.writePlan(sid, "outline", "outline v1");
  gloss(sid, "outline");
  append(sid, [F.approval("outline"), done("outline")]);
  const [ev] = P.confirmsOf(sid, "outline");
  assert.ok(ev, "no plan_confirmed was recorded");
  assert.strictEqual(ev.artifact_sha256, P.shaNow(sid, "outline"));
  const complete = X.ofKind(sid, "step_status", "outline").pop();
  assert.strictEqual(ev.at, complete.at, "the confirmation is not in the completion's batch");
});
test("a repeat with the same content records nothing more", () => {
  const sid = planning("c");
  P.writePlan(sid, "outline", "outline v1");
  gloss(sid, "outline");
  append(sid, [done("outline")]);
  append(sid, [done("outline")]);
  assert.strictEqual(shas(sid, "outline").length, 1);
});
test("an approval of changed content records it only while the step is complete", () => {
  const sid = P.planned("c");
  P.writePlan(sid, "outline", "outline v2");
  append(sid, [F.approval("outline")]);
  assert.deepStrictEqual(shas(sid, "outline").slice(1), [P.shaNow(sid, "outline")], "complete step");
  P.batch(sid, [F.st("outline", "pending")]);
  P.writePlan(sid, "outline", "outline v3");
  append(sid, [F.approval("outline")]);
  assert.strictEqual(shas(sid, "outline").length, 2, "pending step");
});
test("content put back is confirmed again", () => {
  const sid = P.planned("c");
  const first = P.shaNow(sid, "outline");
  for (const v of ["outline v2", "outline v1"]) { P.writePlan(sid, "outline", v); append(sid, [done("outline")]); }
  assert.strictEqual(shas(sid, "outline").length, 3);
  assert.strictEqual(shas(sid, "outline")[2], first);
});
test("a batch that contains a reset confirms nothing", () => {
  const sid = P.planned("c");
  P.writePlan(sid, "clarify_intent", "intent v2");
  const reentry = ["detail", "branching_complete", "write_tests"].map((s) => X.reentryEv(s, "reset", "reset:fixture-2929"));
  append(sid, F.resetEvents("detail", "fixture reset").concat(reentry), { origin: "reset-sentinel" });
  assert.strictEqual(shas(sid, "clarify_intent").length, 1);
  append(sid, [done("clarify_intent")]);
  assert.strictEqual(shas(sid, "clarify_intent").length, 2, "the next real completion confirms it");
});
test("a session with no record gains one at its first change and stays idle", () => {
  const sid = P.planned("c", { unconfirmed: true });
  P.writePlan(sid, "clarify_intent", "intent v2");
  append(sid, [done("clarify_intent")]);
  assert.deepStrictEqual(shas(sid, "clarify_intent"), [P.shaNow(sid, "clarify_intent")]);
  assert.strictEqual(P.stateOf(sid).state, "idle");
});
test("removing an issue line changes neither the version nor the approval", () => {
  const sid = P.planned("c");
  const approve = (s) => P.inConfig(null, () => F.need("hooks/workflow-state/completion-approval.js", "recordPlanApproval")(s, "clarify_intent",
    { source: "confirm-sentinel", reason: "fixture", artifactSha: P.shaNow(s, "clarify_intent"), artifactHashStatus: "recorded" }));
  P.writePlan(sid, "clarify_intent", "intent v2", "- #2929\n- #3004");
  approve(sid);
  assert.strictEqual(shas(sid, "clarify_intent").length, 2, "the changed goal is confirmed");
  P.writePlan(sid, "clarify_intent", "intent v2", "- #2929");
  append(sid, [done("clarify_intent")]);
  assert.strictEqual(shas(sid, "clarify_intent").length, 2, "the issue list is not part of the version");
  assert.strictEqual(effective(sid, "clarify_intent"), "complete");
});
caseEnd();

caseBegin("snapshot-files", "hooks/workflow-state/plan-impact/snapshot-store.js");
test("the snapshot holds the approval range under its hash", () => {
  const sid = P.planned("s", { at: "clarify_intent" });
  P.writePlan(sid, "clarify_intent", "intent v1");
  gloss(sid, "clarify_intent");
  append(sid, [F.approval("clarify_intent"), done("clarify_intent")]);
  const file = P.snapshotPath(sid, "clarify_intent");
  assert.ok(fs.existsSync(file), `no snapshot at ${path.basename(file)}`);
  const text = fs.readFileSync(file, "utf8");
  assert.strictEqual(S.sha(text), P.shaNow(sid, "clarify_intent"));
  assert.ok(!text.includes("#2929"), "the issue list is inside the snapshot");
  assert.deepStrictEqual(fs.readdirSync(P.controlDir(sid)).filter((f) => f.startsWith("plan-confirmed-")), [path.basename(file)], "a temp file was left");
});
test("no plan file: the completion alone is recorded", () => {
  const sid = P.planned("s", { unconfirmed: true });
  fs.rmSync(P.planPath(sid, "outline"));
  const before = X.events(sid).length;
  append(sid, [done("outline")]);
  assert.ok(X.events(sid).length > before, "the completion was not recorded");
  assert.strictEqual(X.statusOf(sid, "outline"), "complete");
  assert.strictEqual(shas(sid, "outline").length, 0);
});
// The step is already complete here, so the glossary boundary cannot be what refuses the batch.
for (const [name, spoil] of [
  ["the plan file exists but cannot be read", (sid) => { fs.rmSync(P.planPath(sid, "outline")); fs.mkdirSync(P.planPath(sid, "outline")); }],
  ["the snapshot cannot be written", (sid) => {
    P.writePlan(sid, "outline", "outline v2");
    fs.rmSync(P.controlDir(sid), { recursive: true, force: true });
    fs.writeFileSync(P.controlDir(sid), "a file where the directory belongs");
  }],
]) {
  test(`${name}: nothing of the batch is written and the reason names the step`, () => {
    const sid = P.planned("s");
    spoil(sid);
    const before = X.events(sid).length;
    assert.throws(() => append(sid, [F.note("outline", "fixture", "x"), done("outline")]), (e) => {
      assert.match(String(e.message), /outline/);
      assert.doesNotMatch(String(e.message), /migrat|glossary/i);
      return true;
    });
    assert.strictEqual(X.events(sid).length, before);
  });
}
caseEnd();

caseBegin("inheritance", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("a downstream session reads the same group and saves under the first_session_id", () => {
  const up = P.due("up");
  const down = `${up}-down`;
  P.inConfig(null, () => F.need("hooks/workflow-state/inheritance/apply.js", "applyInheritance")(down, new Date().toISOString(), up, {}));
  assert.strictEqual(P.confirmsOf(down).length, P.confirmsOf(up).length, "the copy batch added a confirmation");
  assert.deepStrictEqual(P.stateOf(down), P.stateOf(up));
  assert.strictEqual(P.stateOf(down).state, "due");
  // The plan files stay under the first_session_id; the downstream session has none of its own.
  P.writePlan(up, "outline", "outline v2");
  const hash = P.shaNow(up, "outline");
  assert.strictEqual(P.shaNow(down, "outline"), null, "precondition: the downstream session has no plan file of its own");
  const seen = F.need("hooks/workflow-state/plan-impact/version-check.js", "readPlan")(down, "outline", F.read(down));
  assert.deepStrictEqual([seen.ownerSid, seen.sha], [up, hash], "the downstream session does not read the upstream plan");
  const before = shas(down, "outline");
  append(down, [done("outline")]);
  assert.deepStrictEqual(shas(down, "outline"), before.concat(hash));
  const text = fs.readFileSync(P.snapshotPath(up, "outline", hash), "utf8");
  assert.ok(text.includes("outline v2"), text);
  assert.strictEqual(S.sha(text), hash);
  const own = fs.existsSync(P.controlDir(down)) ? fs.readdirSync(P.controlDir(down)) : [];
  assert.deepStrictEqual(own.filter((f) => f.startsWith("plan-confirmed-")), [], "a snapshot was saved under the downstream id");
});
caseEnd();

const V = (over) => Object.assign(S.verdict("agent", "detail"), over);
caseBegin("event-shapes", "hooks/workflow-state/state-io/events.js");
for (const [name, event, ok] of [
  ["a confirmation", S.confirmed("outline", "a".repeat(64)), true],
  ["a none verdict", S.verdict("user", null), true],
  ["a return verdict", V({}), true],
  ["a confirmation with no hash", S.confirmed("outline", undefined), false],
  ["a confirmation of an unknown step", S.confirmed("nowhere", "a".repeat(64)), false],
  ["a verdict with no key", V({ key: undefined }), false],
  ["a verdict by an unknown judge", V({ by: "hook" }), false],
  ["a verdict with an unknown result", V({ result: "maybe" }), false],
  ["a return with no fix", V({ fixes: [] }), false],
  ["a return with no target", V({ return_step: null }), false],
]) {
  test(`event shape: ${name} -> ${ok ? "accepted" : "refused"}`, () => {
    const validate = F.need(EVENTS, "validateEvent");
    if (ok) assert.doesNotThrow(() => validate(event), name);
    // An unknown kind is refused today for another reason, which must not count as this refusal.
    else assert.throws(() => validate(event), (e) => !/EVENT_KINDS/.test(e.message), name);
  });
}
caseEnd();

caseBegin("version-changed-refusal", "hooks/workflow-state/plan-impact/version-check.js");
const refusal = (sid, step) => P.inConfig(null, () => {
  const state = F.read(sid);
  return F.need("hooks/workflow-state/effective-state.js", "gatedCompleteRefusal")(step, state.steps[step].status, state, sid, { repoDir: E.REPO });
});
for (const [name, make, want] of [
  ["the confirmed text", () => P.planned("v"), null],
  ["an edited plan", () => { const s = P.planned("v"); P.writePlan(s, "detail", "edited"); return s; }, "plan-version-changed"],
  ["an edited plan never confirmed", () => { const s = P.planned("v", { unconfirmed: true }); P.writePlan(s, "detail", "edited"); return s; }, null],
]) {
  test(`refusal of a complete detail with ${name}: ${want}`, () => assert.strictEqual(refusal(make(), "detail") || null, want, name));
}
test("a missing approval is reported before a changed version", () => {
  const sid = P.planned("v", { at: "clarify_intent" });
  P.writePlan(sid, "clarify_intent", "intent v1");
  P.batch(sid, [done("clarify_intent"), S.confirmed("clarify_intent", P.shaNow(sid, "clarify_intent"))]);
  P.writePlan(sid, "clarify_intent", "intent v2");
  assert.strictEqual(refusal(sid, "clarify_intent"), "unapproved-complete");
});
caseEnd();

caseBegin("re-completion", "hooks/workflow-state/record-step-verdict.js");
test("advance on a changed plan records the new version; on an unchanged one it is a repeat", () => {
  const sid = P.planned("r");
  const same = advance(sid, "detail");
  assert.deepStrictEqual([same.ok, same.already, shas(sid, "detail").length], [true, true, 1], JSON.stringify(same));
  P.writePlan(sid, "detail", "detail v2");
  gloss(sid, "detail");
  const r = advance(sid, "detail");
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(shas(sid, "detail").slice(1), [P.shaNow(sid, "detail")]);
  assert.strictEqual(P.stateOf(sid).state, "due");
});
caseEnd();

caseBegin("evidence-alone", "hooks/workflow-state/effective-state.js");
for (const [name, unconfirmed, want] of [["never confirmed", true, "complete"], ["confirmed before", false, "pending"]]) {
  test(`a reset detail ${name} reads ${want} from its file`, () => {
    const sid = P.planned("e", { unconfirmed });
    P.reset(sid, "detail");
    gloss(sid, "detail");
    assert.strictEqual(effective(sid, "detail"), want, name);
  });
}
for (const [name, make, want] of [
  ["with no plan change", () => { const s = P.planned("e"); P.reset(s, "write_tests"); return s; }, "complete"],
  ["while the return awaits its reset", () => { const s = P.returning("e", "outline"); P.reset(s, "write_tests"); return s; }, "pending"],
  ["after the return", () => P.returned("e", "write_tests"), "pending"],
]) {
  test(`a reset write_tests ${name} reads ${want} from committed tests`, () =>
    assert.strictEqual(effective(make(), "write_tests"), want, name));
}
test("after the return, advance completes write_tests", () => {
  const sid = P.returned("e", "write_tests");
  assert.strictEqual(effective(sid, "write_tests"), "pending");
  const r = advance(sid, "write_tests");
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(effective(sid, "write_tests"), "complete");
});
caseEnd();

caseBegin("review-backfill", "hooks/workflow-mark/review-tests-handler.js");
for (const [name, make, want] of [
  ["with no plan change", () => { const s = P.planned("b"); P.reset(s, "write_tests"); return s; }, "complete"],
  ["after a return to write_tests", () => P.returned("b", "write_tests"), "pending"],
]) {
  test(`a review_tests record ${name} leaves write_tests ${want}`, () => {
    const sid = make();
    gloss(sid, "review_tests");
    assert.deepStrictEqual([X.statusOf(sid, "write_tests"), X.statusOf(sid, "review_tests")], ["pending", "pending"], "precondition");
    const M = F.mod("hooks/workflow-gate/review-tests-evidence");
    const m = M.computeReviewScopeManifest(E.REPO, { sessionId: sid });
    const fp = M.fingerprintOfManifest(m.files, m.detail);
    const out = X.runHandler(E, "hooks/workflow-mark/review-tests-handler.js", sid, `echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${fp}>>"`);
    assert.deepStrictEqual(out.unapplied.concat(out.fatal), [], "the review itself was refused");
    const review = F.read(sid).steps.review_tests;
    assert.strictEqual(review.status, "complete", "the review itself was not recorded");
    assert.deepStrictEqual(JSON.parse(JSON.stringify(review.review_scope_manifest)), { v: 3, head: m.head, files: m.files, detail: m.detail });
    assert.strictEqual(X.statusOf(sid, "write_tests"), want, name);
  });
}
caseEnd();
