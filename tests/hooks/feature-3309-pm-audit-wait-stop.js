"use strict";
// Tests: hooks/supervisor-guard/audit-arm.js, hooks/stop-premature-stop-guard/close-lane.js, hooks/stop-premature-stop-guard.js, hooks/lib/audit-launch-lines.js, bin/worker-dispatch/workers/session-close-gate.js, hooks/block-main-audit-verdict.js
// Tags: TL2, scope:issue-specific, issue-3309, hooks, stop-hook, pm-session, supervisor-audit, session-close
// #3309: while a plan audit run waits for its PM, no Stop or closing path orders a supervisor-audit subagent for it;
// the closing paths show the next action instead. Real hook processes on real state; the workers run in-process.
// TL3 gap (what this test does NOT catch):
// - a live /session-close that reads the gate JSON and follows audit_wait
// - how the client shows a Stop hook's systemMessage
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hooks.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.WORKFLOW_SESSION_ID;
const restore = isolate();
const V = require("../lib/verbatim-display-fixture");
const G = require("./feature-3309-pm-audit-wait/guidance");
const base = V.base();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = base.transcripts;
process.env.CONV_LANG = "english";
after(restore);

const { mod } = G;
const GUARD = "hooks/supervisor-guard.js";
const WRITE_CODE_DONE = { steps: { write_code: { status: "complete", updated_seq: 999 } } };
const readState = (sid) => mod("hooks/lib/supervisor-state-writer").readState(sid);
const armAlert = (sid) => V.patchSupervisor(sid, { alert: { alert_phase: "pending", alert_armed_at: V.now() } });
const auditCause = (sid) => String(G.auditOf(sid).audit_cause);

// atWriteCode(tag, dest) -> a session whose write_code completes while an outline audit run is open
// (dest undefined: no run at all).
function atWriteCode(tag, dest) {
  const sid = V.newSession(tag, { from: "write_code" });
  const run = dest === undefined ? null : G.leave(sid, { dest });
  V.F.append(sid, [{ ...V.F.st("write_code", "complete"), origin: "mark-step" }]);
  V.call(sid, "ls");
  V.say(sid, "The code is written.");
  return { sid, run };
}
function phaseA(sid, state, over) {
  return mod("hooks/supervisor-guard/audit-arm.js").evaluatePhaseA(sid, state, {
    auditPhase: null, cwd: base.cwd, input: {}, workflowProjection: WRITE_CODE_DONE,
    meta: { sessionId: sid, effectiveSid: sid, stateFilePath: "state", auditAgentPath: "agents/supervisor-audit.md" }, ...over,
  });
}

caseBegin("3309-write-code-stop-keeps-the-pm-run", "hooks/supervisor-guard/audit-arm.js");
for (const withAlert of [false, true]) {
  const label = withAlert ? "with the alert review due" : "alone";
  test(`a Stop after write_code neither arms nor orders an audit over a PM run, ${label}`, () => {
    const control = atWriteCode("arm-none");
    if (withAlert) armAlert(control.sid);
    const c = V.stop(control.sid, GUARD);
    assert.ok(c.block, `control: the Stop hook speaks: rc ${c.rc} ${c.out} ${c.err}`);
    assert.match(auditCause(control.sid), /write_code/, "control: without an open run this Stop arms the audit");

    const { sid, run } = atWriteCode("arm-pm", G.PM_SID);
    if (withAlert) armAlert(sid);
    const before = JSON.stringify(G.auditOf(sid).ledger);
    const r = V.stop(sid, GUARD);
    assert.strictEqual(r.block, withAlert, `only a due alert review speaks: ${r.out} ${r.err}`);
    assert.ok(!G.ordersAudit(r.reason), `no audit launch: ${r.reason}`);
    assert.strictEqual(JSON.stringify(G.auditOf(sid).ledger), before, "no run armed or replaced");
    assert.strictEqual(G.auditOf(sid).audit_run_id, run);
  });
}
caseEnd();

caseBegin("3309-concurrent-gate-and-stop", "hooks/supervisor-guard/audit-arm.js");
for (const mode of [undefined, "bundled"]) {
  test(`a Stop that read the state before the gate armed a PM run shows no launch (${mode || "standalone"})`, () => {
    for (const dest of [G.PM_SID, null]) {
      const sid = V.newSession("race", { from: "write_code" });
      const stale = readState(sid);
      const run = G.leave(sid, { dest });
      const r = phaseA(sid, stale, { mode });
      if (dest === null) assert.ok(r && r.reason.includes(run), `control: a run without a PM is launched: ${JSON.stringify(r)}`);
      else assert.strictEqual(r, null, `a launch of ${run}: ${r && r.reason}`);
      assert.strictEqual(G.auditOf(sid).audit_run_id, run, "the run stays");
    }
  });
}
caseEnd();

// closing(tag, {dest, fallback, phase, alert, running}) -> a session at the closing gate with an open outline audit run.
function closing(tag, { dest = G.PM_SID, fallback, phase, alert = false, running = [] } = {}) {
  const sid = V.newSession(tag);
  const run = G.leave(sid, { dest, fallback });
  if (phase) G.patchAudit(sid, { audit_phase: phase });
  if (alert) armAlert(sid);
  V.call(sid, "ls");
  for (const type of running) V.launch(sid, type);
  V.say(sid, "The review is in progress.");
  return { sid, run };
}

caseBegin("3309-closing-stop-shows-the-wait-and-lets-the-turn-end", "hooks/stop-premature-stop-guard.js");
for (const [name, opts] of [
  ["only the audit waits", {}],
  ["the PM already started on the audit", { phase: "in_progress" }],
  ["the alert review is running", { alert: true, running: [V.PRINTED.alert] }],
]) {
  test(`closing gate, ${name}: the turn ends and the user sees the wait`, () => {
    const { sid, run } = closing("close-pass", opts);
    const r = V.stop(sid, V.PREMATURE);
    assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`);
    assert.ok(r.json, `the hook prints a notice: ${r.out}`);
    assert.ok(!("decision" in r.json), `no decision: ${r.out}`);
    G.assertWaitText(r.notice, run, "systemMessage");
  });
}
caseEnd();

caseBegin("3309-closing-stop-asks-only-for-the-alert-review", "hooks/stop-premature-stop-guard/close-lane.js");
test("closing gate, the alert review is not running: its launch and the wait, no audit launch", () => {
  const { sid, run } = closing("close-note", { alert: true });
  const r = V.stop(sid, V.PREMATURE);
  assert.ok(r.block, `blocks for the alert review: rc ${r.rc} ${r.out} ${r.err}`);
  assert.match(r.reason, /Launch supervisor with/, r.reason);
  G.assertWaitText(r.reason, run, "reason");
});
for (const fallback of [undefined, true]) {
  test(`closing gate, a run ${fallback ? "the user gave to the subagent" : "without a PM"} still has to be launched`, () => {
    const { sid, run } = closing("close-own", { dest: null, fallback });
    const r = V.stop(sid, V.PREMATURE);
    assert.ok(r.block && G.ordersAudit(r.reason) && r.reason.includes(run), `rc ${r.rc} ${r.out} ${r.err}`);
  });
}
caseEnd();

caseBegin("3309-launch-lines-of-a-pm-run", "hooks/lib/audit-launch-lines.js");
test("a run that waits for its PM has no launch lines, one without a PM has", () => {
  for (const dest of [G.PM_SID, null]) {
    const sid = V.newSession("lines");
    const run = G.leave(sid, { dest });
    const lines = mod("hooks/lib/audit-launch-lines.js").auditLaunchLines(sid, readState(sid));
    if (dest === null) assert.ok(lines.includes(`Audit run ID: ${run}`), lines.join("\n"));
    else assert.deepStrictEqual(lines, []);
  }
});
caseEnd();

// closeGate(sid) -> the gate JSON the session-close worker writes.
function closeGate(sid) {
  const logDir = path.join(base.cwd, `logs-${sid}`);
  fs.mkdirSync(logDir);
  const r = mod("bin/worker-dispatch/workers/session-close-gate.js").run(
    { session_id: sid, outcome_json_path: path.join(base.cwd, "absent.json") },
    { entry: "fixture", anchors: { targetMainRoot: base.cwd }, logDir,
      fsguard: { writeFile: (p, body) => { fs.writeFileSync(p, body); return p; } } });
  assert.strictEqual(r.status, "complete", r.summary);
  return JSON.parse(fs.readFileSync(V.controlFile(sid, "session-close-gate.json"), "utf8"));
}

caseBegin("3309-session-close-gate-json", "bin/worker-dispatch/workers/session-close-gate.js");
for (const withAlert of [false, true]) {
  test(`the gate JSON of a run that waits for its PM carries audit_wait, not audit_launch${withAlert ? ", with the alert review due" : ""}`, () => {
    const sid = V.newSession("gate-pm");
    const run = G.leave(sid);
    if (withAlert) armAlert(sid);
    const gate = closeGate(sid);
    assert.strictEqual(gate.gate_action, "yield");
    assert.ok(!("audit_launch" in gate), JSON.stringify(gate));
    assert.strictEqual(typeof gate.audit_wait, "string", JSON.stringify(gate));
    G.assertWaitText(gate.audit_wait, run, "audit_wait");
  });
}
test("the gate JSON of a run without a PM carries audit_launch, not audit_wait", () => {
  const sid = V.newSession("gate-own");
  const run = G.leave(sid, { dest: null });
  const gate = closeGate(sid);
  assert.ok((gate.audit_launch || []).includes(`Audit run ID: ${run}`), JSON.stringify(gate));
  assert.ok(!("audit_wait" in gate), JSON.stringify(gate));
});
caseEnd();

caseBegin("3309-subagent-verdict-refusal-names-the-gate", "hooks/block-main-audit-verdict.js");
test("a subagent refused the verdict of a run under an assigned PM is pointed at the gate", () => {
  // Required here: it pins the PM registry of its stub, which the cases above run without.
  const PR = require("./feature-2853-pre-confirm-audit/pm-route-cases");
  const F = PR.fx();
  const A = F.pm("pm-a");
  // subagentWrite(sid, run) -> the hook's answer to the audit subagent writing the run's verdict.
  function subagentWrite(sid, run) {
    const cli = path.join(G.ROOT, "bin", "supervisor-write-audit-verdict").replace(/\\/g, "/");
    const command = `node "${cli}" --session-id ${sid} --audit-run-id ${run} --verdict CONTINUE --verdict-summary "ok"`;
    const r = V.run("hooks/block-main-audit-verdict.js", [], { env: PR.pmEnv(), input: JSON.stringify({
      session_id: sid, agent_id: "a3309", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command },
    }) });
    return JSON.parse(r.out);
  }
  F.setOwners({ 3901: null });
  const own = PR.session([3901]);
  assert.strictEqual(subagentWrite(own, G.leave(own, { dest: null })).decision, "approve", "control: without a PM the subagent writes");

  F.setOwners({ 3901: A });
  // The second run was armed before the PM was assigned, so no record names its destination.
  for (const dest of [A.session_id, null]) {
    const sid = PR.session([3901]);
    const run = G.leave(sid, { dest });
    const json = subagentWrite(sid, run);
    assert.strictEqual(json.decision, "block", JSON.stringify(json));
    assert.ok(json.reason.includes(run), json.reason);
    assert.match(json.reason, /next-step"? --gate/);
    assert.ok(!G.ordersAudit(json.reason), json.reason);
  }
});
caseEnd();
