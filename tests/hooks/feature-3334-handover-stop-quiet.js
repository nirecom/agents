"use strict";
// Tests: hooks/stop-confirm-plan-guard.js, hooks/stop-premature-stop-guard.js, hooks/lib/stop-exemption-policy.js, hooks/supervisor-guard.js, hooks/progress-nudge/evaluate.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover, stop-hook
//
// #3334: while a handover is pending, no other Stop hook sends the session back to work; a text the user has not seen
// still comes first, and without a handover each hook speaks as before.
// TL3 gap: Claude Code running all Stop hooks of one turn in parallel.
// Closest-to-action mitigation: each hook runs as a real process on a Stop payload, with and without the handover.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");
const V = require("../lib/verbatim-display-fixture");
const X = require("../lib/approval-scene-fixture");

const { P } = F;
const mod = (rel) => require(path.join(P.ROOT, rel));
after(() => { X.finish(); F.cleanup(); });

const TEXT = "The report is half done. Next I will edit report.js.";
// turn(sid) -> the transcript of a turn that did work, so no hook takes it for an answer to the user.
function turn(sid) {
  const file = path.join(process.env.CLAUDE_TRANSCRIPT_BASE_DIR, `${sid}.jsonl`);
  const at = F.iso(Date.now());
  const says = (content) => ({ type: "assistant", timestamp: at, message: { id: `m${content[0].type}`, role: "assistant", content } });
  fs.writeFileSync(file, [
    { type: "user", timestamp: at, message: { role: "user", content: "go" } },
    says([{ type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test" } }]),
    { type: "user", timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
    says([{ type: "text", text: TEXT }]),
  ].map((l) => JSON.stringify(l)).join("\n"));
  return file;
}
function stop(rel, sid) {
  const r = F.node(rel, [], { input: { session_id: sid, cwd: F.REPO, hook_event_name: "Stop", transcript_path: turn(sid), last_assistant_message: TEXT, background_tasks: [] } });
  return Object.assign(r, { blocked: Boolean(r.json && r.json.decision === "block") });
}
const offer = (sid, armed, o) => F.putControl(F.background(sid, o), { compactions: F.DUE, armed_step: armed, offered_at: F.iso(Date.now()) });
const ticketOf = (sid, status, issuedAt = Date.now()) => F.putTicket({ status, downstream: { sid } }, { issuedAt });

// Each scene: a session at `step` in which the hook blocks a plain Stop.
const at = (step) => () => F.workflowAt(step, { skipped: ["review_tests"] });
function alerted() {
  const sid = at("run_tests")();
  const shared = mod("hooks/lib/supervisor-state-writer/shared.js");
  const st = mod("hooks/lib/supervisor-state-schema.js").createEmptyState(sid);
  Object.assign(st.alert, { alert_phase: "pending", cumulative_severity: "error", findings: [{ severity: "error", detail: "fixture", categories: ["workflow"], reporter: "fixture", timestamp: F.iso(Date.now()) }] });
  const file = shared.getStatePath(sid, { forWrite: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  shared.writeAtomic(file, st);
  return sid;
}
const C4 = "hooks/stop-premature-stop-guard.js";
const C2 = "hooks/supervisor-guard.js";
const CONFIRM = "hooks/stop-confirm-plan-guard.js";
const prScenes = new Map();
function awaitingRelease() {
  const s = X.scene("pr");
  prScenes.set(s.sid, s);
  return s.sid;
}
// stopped(hook, sid) -> the hook's answer; a PR scene brings its own repo, forge and transcript.
async function stopped(hook, sid) {
  const s = prScenes.get(sid);
  if (!s) return stop(hook, sid);
  X.newTurn(s);
  X.work(s);
  const r = await X.stop(s, X.unshown(s, TEXT));
  return Object.assign(r, { blocked: Boolean(r.json && r.json.decision === "block") });
}
const SCENES = [[C4, at("run_tests"), "write_code"], [C2, alerted, "write_code"], [CONFIRM, awaitingRelease, "review_docs"]];

caseBegin("handover-quiet-blocks", "hooks/supervisor-guard.js");
for (const [hook, scene, armed] of SCENES) {
  test(`${hook}: blocks as before without a handover`, async () => {
    const r = await stopped(hook, scene());
    assert.ok(r.blocked, r.out);
  });
  test(`${hook}: silent from the signal on, and back once the handover is put off`, async () => {
    const sid = scene();
    offer(sid, armed);
    const r = await stopped(hook, sid);
    assert.deepStrictEqual([r.code, r.blocked], [0, false], r.out);
    F.putControl(sid, { compactions: F.DUE, hold_until: F.DUE + 1 });
    assert.ok((await stopped(hook, sid)).blocked, "never came back");
  });
  test(`${hook}: silent in a downstream that has not taken over, and only there`, async () => {
    for (const [name, status, issued, quiet] of [["past its deadline", "issued", Date.now() - F.DAY, false], ["established", "established", undefined, false], ["issued", "issued", undefined, true]]) {
      const sid = scene();
      F.putControl(sid, { as_downstream: ticketOf(sid, status, issued).ticket_id });
      assert.strictEqual((await stopped(hook, sid)).blocked, !quiet, name);
    }
  });
}
test("a broken control file silences nothing", () => {
  const sid = F.background(at("run_tests")());
  F.putControl(sid, "x");
  assert.ok(stop(C4, sid).blocked);
});
caseEnd();

caseBegin("handover-quiet-matrix", "hooks/lib/stop-exemption-policy.js");
test("the exemption covers C4, C2 and next-step, not the prompt notice, and the session row answers it", () => {
  const row = mod("hooks/lib/stop-exemption-policy.js").EXEMPTION_MATRIX["session-handover"];
  assert.deepStrictEqual(row, { c4: true, c2: true, nextStep: true, promptNotify: false });
  const g = mod(C4);
  const first = (sid) => g.firstExemption("session", { sid, cwd: F.REPO }, g.buildExemptionDeps(), []);
  const sid = at("run_tests")();
  assert.strictEqual(first(sid), null);
  offer(sid, "write_code");
  assert.strictEqual(first(sid), "session-handover");
});
caseEnd();

caseBegin("handover-quiet-unshown-text", "hooks/stop-confirm-plan-guard.js");
test("a text the user has not seen is still asked for during a handover", () => {
  const sid = V.newSession("handover");
  offer(sid, "merge_to_main", { home: V.base().home });
  V.placeEntry(sid, V.REPORT, "## Final Report\n- alpha");
  V.say(sid, "The close is done.");
  assert.ok(V.stop(sid, V.DISPLAY).block);
});
caseEnd();

caseBegin("handover-quiet-progress", "hooks/progress-nudge/evaluate.js");
test("the progress request of a Stop is held, not lost; the one after a tool call is not held", () => {
  const { evaluate } = mod("hooks/progress-nudge/evaluate.js");
  const PF = mod("hooks/lib/progress-file");
  const go = (sid, event) => evaluate({ sid, event, tool: event === "Stop" ? null : "Bash", transcriptPath: turn(sid), now: Date.now() });
  const fresh = () => { const sid = F.workflowAt("review_tests"); F.mark(sid, "review_tests", "skipped"); return sid; };
  assert.ok(go(fresh(), "Stop"), "the scene asks for nothing");
  const sid = fresh();
  offer(sid, "review_tests");
  assert.strictEqual(go(sid, "Stop"), null);
  assert.ok(!(PF.readPressure(sid) || {}).event_cursor, "the steps count as asked for");
  F.putControl(sid, { compactions: F.DUE, hold_until: F.DUE + 1 });
  assert.ok(go(sid, "Stop"), "the request was lost");
  const tool = fresh();
  offer(tool, "review_tests");
  assert.ok(go(tool, "PostToolUse"));
});
caseEnd();
