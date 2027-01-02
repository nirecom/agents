"use strict";
// Tests: hooks/lib/pm-audit-wait.js, hooks/workflow-gate/user-verified-audit.js, hooks/lib/presentation-pending.js, hooks/lib/null-freshness.js
// Tags: TL2, scope:issue-specific, issue-3309, hooks, pm-session, user-verified, supervisor-audit, pr-link, release-readiness
// #3309: a plan audit run that still waits for its PM keeps the release closed without being replaced: the TR5
// gate, bin/pr-link, the release judges and the pre-merge check all point at `next-step --gate`.
// TL3 gap (what this test does NOT catch):
// - a real PM session writing the verdict, a real forge (gh is a scripted stand-in)
// - a live model running the gate after the refusal and then the stopped command
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hooks.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.WORKFLOW_SESSION_ID;
const restore = isolate();
const NO_GIT = fs.mkdtempSync(path.join(os.tmpdir(), "f3309-nogit-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = NO_GIT;
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const G = require("./feature-3309-pm-audit-wait/guidance");
after(() => {
  X.finish();
  restore();
  try { fs.rmSync(NO_GIT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const { mod } = G;
const WAIT = "hooks/lib/pm-audit-wait.js";
const AUDIT = () => mod("hooks/workflow-gate/user-verified-audit.js");

// sceneOf(tr5) -> a release whose PM review is settled: tr5 is "missing" | "settled" | "stale" (the plan changed later).
function sceneOf(tr5) {
  const s = B.pmScene({ noAudit: tr5 === "missing" });
  s.ask(1);
  s.ok(1);
  if (tr5 === "stale") fs.appendFileSync(path.join(s.plansDir, `${s.sid}-detail.md`), "\nrevised after the audit\n");
  return s;
}
const leave = (s, opts) => X.inScene(s, () => G.leave(s.sid, opts));
const judge = (s, cwd) => X.inScene(s, () => AUDIT().judgeUserVerifiedAudit(s.sid, cwd || s.cwd));
const gate = (s) => X.spawnHook("hooks/workflow-gate.js", { session_id: s.sid, transcript_path: s.transcript, cwd: s.cwd,
  hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: X.command(s), description: "approval" } }, X.envOf(s), s.cwd);

const SCENES = {
  "no TR5 run exists": { tr5: "missing" },
  "the plan changed after the TR5 run": { tr5: "stale" },
  "the freshness key is null": { tr5: "settled", cwd: NO_GIT },
  "no TR5 run exists and the freshness key is null": { tr5: "missing", cwd: NO_GIT },
};

caseBegin("pm-wait-run-is-the-one-condition", "hooks/lib/pm-audit-wait.js");
test("pmWaitRun returns the waiting run with its step, destination, phase and triggers", () => {
  const s = sceneOf("missing");
  const run = leave(s, { step: "detail" });
  const { pmWaitRun } = mod(WAIT);
  const want = { runId: run, step: "detail", dest: G.PM_SID, phase: "pending", trIds: ["TR3"] };
  assert.deepStrictEqual(pmWaitRun(G.auditOf(s.sid)), want);
  G.patchAudit(s.sid, { audit_phase: "in_progress" });
  assert.deepStrictEqual(pmWaitRun(G.auditOf(s.sid)), Object.assign(want, { phase: "in_progress" }));
});
test("pmWaitRun is null for every run no PM can settle", () => {
  const { pmWaitRun } = mod(WAIT);
  const plain = sceneOf("missing");
  leave(plain, { dest: null });
  assert.strictEqual(pmWaitRun(G.auditOf(plain.sid)), null, "no destination");
  const user = sceneOf("missing");
  leave(user, { dest: null, fallback: true });
  assert.strictEqual(pmWaitRun(G.auditOf(user.sid)), null, "given to the subagent by the user");
  const s = sceneOf("missing");
  const run = leave(s);
  const live = G.auditOf(s.sid);
  for (const phase of ["frozen", "done", null]) assert.strictEqual(pmWaitRun(Object.assign({}, live, { audit_phase: phase })), null, String(phase));
  const ledger = live.ledger.map((e) => (e.id === run ? Object.assign({}, e, { cause: "step-complete:user_verification" }) : e));
  assert.strictEqual(pmWaitRun(Object.assign({}, live, { ledger })), null, "not a plan audit");
  for (const audit of [{}, null, undefined]) assert.strictEqual(pmWaitRun(audit), null, JSON.stringify(audit));
});
test("describePmWait names the run and the way on, and no session id", () => {
  const s = sceneOf("missing");
  const run = leave(s);
  const { pmWaitRun, describePmWait } = mod(WAIT);
  const text = describePmWait(pmWaitRun(G.auditOf(s.sid)));
  G.assertWaitText(text, run, "describePmWait");
  assert.ok(!text.includes(s.sid), text);
});
caseEnd();

caseBegin("tr5-gate-waits-for-the-pm", "hooks/workflow-gate/user-verified-audit.js");
for (const [name, sc] of Object.entries(SCENES)) {
  test(`${name} -> pm-wait, nothing armed, nothing written`, () => {
    const s = sceneOf(sc.tr5);
    const run = leave(s);
    const before = G.stateBytes(s.sid);
    const r = judge(s, sc.cwd);
    assert.strictEqual(r.action, "pm-wait", JSON.stringify(r));
    G.assertWaitText(r.reason, run, name);
    assert.strictEqual(r.openRun && r.openRun.id, run);
    let blocked = null;
    let approved = false;
    X.inScene(s, () => AUDIT().checkUserVerifiedAudit(s.sid, sc.cwd || s.cwd, { approveFn: () => { approved = true; }, blockFn: (t) => { blocked = t; } }));
    assert.strictEqual(approved, false);
    G.assertWaitText(blocked, run, `${name}: the refusal`);
    assert.strictEqual(G.stateBytes(s.sid), before, "the supervisor state changed");
  });
}
const RUNS = {
  "a clarify_intent run": (s) => leave(s, { step: "clarify_intent" }),
  "a detail run": (s) => leave(s, { step: "detail" }),
  "a run its PM already started on": (s) => { const run = leave(s); G.patchAudit(s.sid, { audit_phase: "in_progress" }); return run; },
  "a run that inherited a code trigger": (s) => {
    X.inScene(s, () => mod("hooks/lib/supervisor-state-writer/audit-run.js").armAuditRun(s.sid, { tr_ids: ["TR4"], cause: "step-complete:write_code", launch_shown: true }));
    const run = leave(s);
    assert.deepStrictEqual(G.auditOf(s.sid).ledger.find((e) => e.id === run).tr_ids, ["TR2", "TR4"], "fixture: the trigger was inherited");
    return run;
  },
};
for (const [name, prepare] of Object.entries(RUNS)) {
  test(`${name} -> pm-wait`, () => {
    const s = sceneOf("missing");
    const run = prepare(s);
    const before = G.stateBytes(s.sid);
    const r = judge(s);
    assert.strictEqual(r.action, "pm-wait", JSON.stringify(r));
    G.assertWaitText(r.reason, run, name);
    assert.strictEqual(G.stateBytes(s.sid), before, "the supervisor state changed");
  });
}
test("the real workflow-gate.js refuses the approval echo with the same way on", async () => {
  const s = sceneOf("missing");
  const run = leave(s);
  const r = await gate(s);
  assert.ok(J.denies(r), J.show(r));
  G.assertWaitText(J.reasonOf(r), run, "workflow-gate.js");
  assert.deepStrictEqual(B.auditOf(s), { id: run, runs: [run] });
});
test("a standing TR5 BLOCK still holds before the wait", () => {
  const s = sceneOf("settled");
  X.settlePrAudit(s, "BLOCK");
  leave(s);
  assert.strictEqual(judge(s).action, "hold");
});
test("after the PM's verdict the TR5 audit is armed for the subagent", async () => {
  const s = sceneOf("missing");
  const run = leave(s);
  X.inScene(s, () => require("../lib/pre-confirm-audit-settle").finalize(s.sid, run, "CONTINUE"));
  const r = await gate(s);
  assert.ok(J.denies(r), J.show(r));
  const a = G.auditOf(s.sid);
  const now = a.ledger.find((e) => e.id === a.audit_run_id);
  assert.notStrictEqual(now.id, run);
  assert.ok(now.tr_ids.includes("TR5"), JSON.stringify(now));
  assert.strictEqual(mod("hooks/lib/pm-review-writer.js").destOfRun(a.findings || [], now.id) || null, null, "TR5 has no PM destination");
  assert.ok(G.ordersAudit(J.reasonOf(r)), J.reasonOf(r));
});
const SAME = {
  "a run without a destination": (s) => leave(s, { dest: null }),
  "a run the user gave to the subagent": (s) => leave(s, { dest: null, fallback: true }),
  "a frozen run with a destination": (s) => { const run = leave(s); G.patchAudit(s.sid, { audit_phase: "frozen" }); return run; },
};
for (const [name, prepare] of Object.entries(SAME)) {
  test(`unchanged: ${name} -> arm`, () => {
    const s = sceneOf("missing");
    const run = prepare(s);
    const r = judge(s);
    assert.strictEqual(r.action, "arm", JSON.stringify(r));
    assert.strictEqual(r.openRun.id, run);
  });
}
caseEnd();

caseBegin("release-readers-see-a-closed-release", "hooks/lib/presentation-pending.js");
for (const tr5 of ["missing", "stale"]) {
  test(`bin/pr-link prints no URL and keeps the run, with and without --restart-audit (TR5 ${tr5})`, () => {
    const s = sceneOf(tr5);
    const run = leave(s);
    const before = G.stateBytes(s.sid);
    for (const args of [[], ["--restart-audit"]]) {
      const r = B.prLink(s, ...args);
      B.holdsLine(r, `pr-link ${args}`);
      G.assertWaitText(r.out, run, `pr-link ${args}`);
      assert.strictEqual(G.stateBytes(s.sid), before, `pr-link ${args}: the supervisor state changed`);
    }
  });
}
for (const tr5 of ["missing", "stale"]) {
  test(`the presentation is pending and not ready, and the release is not ready (TR5 ${tr5})`, () => {
    const s = sceneOf(tr5);
    leave(s);
    X.inScene(s, () => {
      const p = mod("hooks/lib/presentation-pending.js").pendingPresentation(s.sid, { cwd: s.cwd });
      assert.deepStrictEqual([p.kind, p.ready], ["pending", false], JSON.stringify(p));
      assert.strictEqual(mod("hooks/workflow-gate/release-readiness.js").judgeReleaseReadiness(s.sid, s.cwd).ready, false);
    });
  });
}
caseEnd();

caseBegin("pre-merge-refusal-names-the-way-on", "hooks/lib/null-freshness.js");
// preMerge(s, cwd) -> the refusal of the pre-merge check, or null when it lets the merge through.
function preMerge(s, cwd) {
  let denied = null;
  X.inScene(s, () => mod("hooks/workflow-gate/supervisor-check.js").checkSupervisorPreMerge(s.sid, "squash", cwd, { blockFn: (t) => { denied = String(t); } }));
  return denied;
}
for (const [name, cwdOf] of [["a freshness key", (s) => s.cwd], ["a null freshness key", () => NO_GIT]]) {
  test(`with ${name} the merge is refused with the wait text`, () => {
    const s = sceneOf("settled");
    assert.strictEqual(preMerge(s, s.cwd), null, "fixture: the settled release may merge");
    const run = leave(s);
    G.assertWaitText(preMerge(s, cwdOf(s)), run, name);
  });
}
for (const [name, prepare] of Object.entries(SAME)) {
  test(`unchanged: ${name} is refused before the merge as it was`, () => {
    const s = sceneOf("settled");
    const run = prepare(s);
    const want = /frozen/.test(name) ? "Run bin/pr-link again to arm a fresh audit." : `Run agents/supervisor-audit.md for ${run}, then retry.`;
    const text = preMerge(s, s.cwd);
    assert.ok(text && text.includes(want), String(text));
  });
}
test("describeUnsettled carries the wait of unsettledAuditRun", () => {
  const NF = mod("hooks/lib/null-freshness.js");
  const s = sceneOf("settled");
  const run = leave(s);
  const unsettled = NF.unsettledAuditRun(G.auditOf(s.sid));
  assert.deepStrictEqual([unsettled.id, unsettled.phase, unsettled.pmWait && unsettled.pmWait.runId], [run, "pending", run]);
  G.assertWaitText(NF.describeUnsettled(unsettled), run, "describeUnsettled");
});
caseEnd();
