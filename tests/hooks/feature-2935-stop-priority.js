"use strict";
// Tests: hooks/lib/stop-block-priority.js, hooks/lib/stop-exemption-policy.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js
// Tags: TL2, hooks, stop-hook, c4, c2, jev, supervisor-guard, premature-stop, exemption, pending-presentation, stop-priority, scope:issue-specific
// #2935 S8: while an approval waits for its presentation, C4 (with Jev under it) and each block of the
// supervisor guard stay silent and leave their own state as it was, so the deferred block still comes
// later. Which hook speaks when all of them run on one Stop: feature-2935-approval-priority*.js.
// TL3 gap (what this test does NOT catch):
// - Claude Code running all Stop hooks of one turn in parallel and choosing among their blocks
// Closest-to-action mitigation: each hook runs as a real process on a Stop payload and a real git repo.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const JV = require("./feature-2461-jev/fixture");
const { finding } = require("./feature-2698-supervisor/audit-scene");
const mock = JV.startMock(path.join(X.PS.TMP, "jev-mock"));
after(() => { mock.stop(); X.finish(); restore(); });

const hook = (p) => require(path.join(X.ROOT, "hooks", p));
const C4 = "hooks/stop-premature-stop-guard.js";
const C2 = "hooks/supervisor-guard.js";
const CLAUDE = `${X.PS.TMP}/claude-config`;

// started(o): the outline waits for its approval in a started workflow; o.noFile leaves nothing to present.
function started(o) {
  const s = X.scene("outline", o);
  X.wf().markStep(s.sid, "workflow_init", "complete");
  s.transcript = `${CLAUDE}/projects/fixture/${s.sid}.jsonl`;
  newTurn(s);
  return s;
}
// newTurn(s): a new turn whose prompt-turn file names the transcript, as Jev needs.
function newTurn(s) {
  X.newTurn(s);
  X.PS.writePromptTurnFile(s.sid, { turn_id: s.turn.turnId, created_at: X.PS.iso(Date.now()), transcript_path: s.transcript });
}
// run(s, rel, env): one Stop hook at the end of a turn that did work and shows no line.
function run(s, rel, env) {
  const text = "The outline is being written. Next I will edit report.js.";
  X.work(s);
  X.say(s, text);
  return X.spawnHook(rel, X.stopInput(s, text), X.envOf(s, env), s.cwd);
}
const supState = (s) => hook("lib/supervisor-state-writer.js").readState(s.sid);
// seedSup(s, alert): these alert fields set in the session's supervisor state, which also holds the plan's settled audit;
// its verdict counts as already shown, since an unshown one takes the next Stop for itself.
function seedSup(s, alert) {
  const p = hook("lib/supervisor-state-writer/shared.js");
  const st = supState(s) || hook("lib/supervisor-state-schema.js").createEmptyState(s.sid);
  Object.assign(st.alert, alert);
  st.audit.audit_phase = null;
  p.writeAtomic(p.getStatePath(s.sid, { forWrite: true }), st);
}
const nextStep = (s, action) => ({ NODE_OPTIONS: `${JV.fakeNextStepEnv("x").NODE_OPTIONS} ${X.envOf(s).NODE_OPTIONS || ""}`,
  FAKE_NEXT_STEP: `stdout:ACTION=${action}\\nNEXT_SKILL=research\\n` });

caseBegin("priority-constant", "hooks/lib/stop-block-priority.js");
test("STOP_BLOCK_PRIORITY orders confirm guard > supervisor > premature-stop > Jev", () => {
  const { STOP_BLOCK_PRIORITY } = hook("lib/stop-block-priority.js");
  assert.ok(Array.isArray(STOP_BLOCK_PRIORITY) && Object.isFrozen(STOP_BLOCK_PRIORITY), "a frozen array");
  const idx = [/confirm/i, /supervisor/i, /premature/i, /jev/i].map((re) => STOP_BLOCK_PRIORITY.findIndex((x) => re.test(String(x))));
  assert.ok(idx.every((i) => i >= 0), `every issuer named: ${JSON.stringify(STOP_BLOCK_PRIORITY)}`);
  assert.deepStrictEqual(idx.slice().sort((a, b) => a - b), idx, `order: ${JSON.stringify(STOP_BLOCK_PRIORITY)}`);
});
caseEnd();

caseBegin("matrix-row-pending-presentation", "hooks/lib/stop-exemption-policy.js");
test("EXEMPTION_MATRIX row pending-presentation = {c4:true, c2:true, nextStep:false, promptNotify:false}", () => {
  const { EXEMPTION_MATRIX } = hook("lib/stop-exemption-policy.js");
  assert.deepStrictEqual(EXEMPTION_MATRIX["pending-presentation"], { c4: true, c2: true, nextStep: false, promptNotify: false });
});
test("the real buildExemptionDeps: the session row answers pending-presentation, null with nothing to present", () => {
  const g = hook("stop-premature-stop-guard.js");
  const first = (s) => X.inScene(s, () => g.firstExemption("session", { sid: s.sid, cwd: s.cwd }, g.buildExemptionDeps(), []));
  assert.strictEqual(first(started()), "pending-presentation");
  assert.strictEqual(first(started({ noFile: true })), null, "control");
});
caseEnd();

caseBegin("c4-yields-to-presentation", "hooks/stop-premature-stop-guard.js");
test("control: nothing to present -> the C4 block and its finding", async () => {
  const s = started({ noFile: true });
  const r = await run(s, C4, nextStep(s, "invoke"));
  assert.ok(J.blocked(r) && /\[C4 premature-stop\]/.test(J.reasonOf(r)), J.show(r));
});
test("an approval waits -> exit 0, no output, no finding", async () => {
  const s = started();
  const r = await run(s, C4, nextStep(s, "invoke"));
  assert.deepStrictEqual([r.code, r.out.trim()], [0, ""], J.show(r));
  const st = supState(s);
  assert.deepStrictEqual((st && st.layer1 && st.layer1.findings) || [], [], "no premature-stop finding");
});
caseEnd();

// The four blocks of the supervisor guard: seed(s) arms one, run(s) ends the turn, re names the block.
const HANG = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';
function hangStop(s) {
  const text = "Marking the step.";
  X.say(s, text);
  const call = { type: "assistant", uuid: `hang-${s.sid}-${Date.now()}`, message: { role: "assistant",
    content: [{ type: "text", text }, { type: "tool_use", id: "toolu_hang", name: "Bash", input: { command: HANG } }] } };
  fs.appendFileSync(s.transcript, `${JSON.stringify(call)}\n`);
  return X.spawnHook(C2, X.stopInput(s, text), X.envOf(s), s.cwd);
}
const C2_BLOCKS = {
  "an armed alert": { seed: (s) => seedSup(s, { alert_armed_at: new Date().toISOString(), alert_phase: "pending" }), re: /scheduled review/ },
  "a cumulative severity of error": {
    seed: (s) => seedSup(s, { alert_phase: "pending", cumulative_severity: "error", findings: [finding("error", "fixture error")] }),
    re: /cumulative_severity=error/ },
  "a sentinel hang": { seed: () => {}, stop: hangStop, re: /sentinel hang detected/ },
  "an unconsumed audit edge (Phase A)": { seed(s) { X.wf().markStep(s.sid, "write_code", "complete"); seedSup(s, {}); }, re: /supervisor-audit/ },
};
caseBegin("c2-yields-to-presentation", "hooks/supervisor-guard.js");
for (const [name, b] of Object.entries(C2_BLOCKS)) {
  const stop = b.stop || ((s) => run(s, C2));
  const blocks = (r, what) => assert.ok(J.blocked(r) && b.re.test(J.reasonOf(r)), `${what}: ${J.show(r)}`);
  test(`control: ${name}, nothing to present -> C2 blocks`, async () => {
    const s = started({ noFile: true });
    b.seed(s);
    blocks(await stop(s), "control");
  });
  test(`${name} while an approval waits -> C2 silent, its state unchanged; the approval settled -> blocks the next Stop`, async () => {
    const s = started();
    b.seed(s);
    const before = supState(s);
    J.quiet(await stop(s), name);
    assert.deepStrictEqual(supState(s), before, `${name}: the supervisor state was changed`);
    newTurn(s);
    await J.reachDialog(s, name);
    await X.mark(s);
    assert.ok(X.approvalsOf(s) >= 1, "setup: the approval is recorded");
    newTurn(s);
    blocks(await stop(s), "after the approval");
  });
}
caseEnd();

// Jev runs under C4's route: while an approval waits no question is sent to it at all.
caseBegin("jev-yields-to-presentation", "hooks/stop-premature-stop-guard.js");
async function jevAsked(o) {
  const s = started(Object.assign({ conf: { JEV_AUTO_CONTINUE: "on" } }, o));
  mock.conv(0.02, { "work-remaining": 0.97 });
  const before = mock.count("systemone");
  const r = await run(s, C4, Object.assign(nextStep(s, "blocked"), { JEV: "on", TYPESAFE_API_KEY: JV.SENTINEL_KEY, JEV_BASE_URL: mock.url, CLAUDE_CONFIG_DIR: CLAUDE }));
  return { r, asked: mock.count("systemone") - before };
}
test("control: nothing to present -> Jev is asked and its block comes", async () => {
  const { r, asked } = await jevAsked({ noFile: true });
  assert.strictEqual(asked, 1, J.show(r));
  assert.ok(J.blocked(r), J.show(r));
});
test("an approval waits -> Jev is not asked, no output", async () => {
  const { r, asked } = await jevAsked();
  assert.strictEqual(asked, 0, "Jev was asked");
  J.quiet(r, "jev");
});
caseEnd();
