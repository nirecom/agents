#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/next-step/half-closed.js, bin/workflow/lib/next-step/verdict.js, bin/session-close-complete.js, hooks/stop-premature-stop-guard.js, bin/state-dir-relocation, hooks/lib/workflow-exits.js, hooks/workflow-state/state-io/state-root.js
// Tags: TL2, next-step, session-close, final-report, upgrade, scope:issue-specific, pwsh-not-required
// #3382: a state left with only pre_final_report_gate complete is sent back to /session-close and can be
// finished there; a state with both marks is finished as before.
// TL3 gap (what this test does NOT catch):
// - the model running /session-close from the next-step answer
// Closest-to-action mitigation: next-step, the Stop hook and the closing CLI run as child processes on one state file.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

function nextStep(sid) {
  const r = V.run("bin/workflow/next-step", ["--session", sid]);
  const field = (k) => (new RegExp(`^${k}='?([^'\\n]*)`, "m").exec(r.out) || [])[1];
  return { ...r, action: field("ACTION"), skill: field("NEXT_SKILL"), reason: field("REASON") };
}
const HALF = { from: V.FINAL };
const work = (sid) => { V.call(sid, "ls"); V.say(sid, "The close is done."); };

caseBegin("half-closed-is-sent-back", "bin/workflow/lib/next-step/half-closed.js");
test("only the first mark complete: next-step names /session-close, for both deliverable types", () => {
  for (const [name, opts] of [["wf-code", {}], ["wf-meta", { deliverable: "wf-meta" }]]) {
    const r = nextStep(V.newSession(`half-${name}`, { ...HALF, ...opts }));
    assert.deepStrictEqual([r.action, r.skill, r.reason], ["invoke", "session-close", V.GATE], `${name}: ${r.out} ${r.err}`);
  }
});
caseEnd();

caseBegin("half-closed-control-done", "bin/workflow/lib/next-step/verdict.js");
test("both marks complete: the answer is still done", () => {
  const r = nextStep(V.newSession("done", { from: null }));
  assert.deepStrictEqual([r.action, r.reason], ["done", "workflow-complete"], `${r.out} ${r.err}`);
});
test("WORKFLOW_OFF and an aborted workflow are not sent back", () => {
  for (const [name, act] of [["off", V.workflowOff], ["aborted", V.abort]]) {
    const sid = V.newSession(`half-${name}`, HALF);
    act(sid);
    const r = nextStep(sid);
    assert.strictEqual(r.rc, 0, `${name}: next-step answers: ${r.err}`);
    assert.ok(r.action, `${name}: an ACTION line: ${r.out}`);
    assert.notStrictEqual(r.skill, "session-close", `${name}: ${r.out}`);
    work(sid);
    const s = V.stop(sid, V.PREMATURE);
    assert.deepStrictEqual([s.rc, s.block], [0, false], `${name}: the Stop passes: ${s.out}`);
  }
});
caseEnd();

caseBegin("half-closed-stop-blocks", "hooks/stop-premature-stop-guard.js");
test("the Stop asks for /session-close, and stays silent once both marks are complete", () => {
  const sid = V.newSession("stop", HALF);
  work(sid);
  const r = V.stop(sid, V.PREMATURE);
  assert.strictEqual(r.block, true, `block: rc ${r.rc} ${r.out} ${r.err}`);
  assert.match(r.reason, /\/session-close/, "names the skill");
  V.assertTwoExits(r.reason, "half closed");
  const done = V.newSession("stopdone", { from: null });
  work(done);
  assert.strictEqual(V.stop(done, V.PREMATURE).block, false, "both complete");
});
caseEnd();

caseBegin("half-closed-is-finished", "bin/session-close-complete.js");
test("running the close again adds final_report and leaves the first mark as it was", () => {
  const sid = V.newSession("finish", HALF);
  const gate = V.F.raw(sid).events.filter((e) => e.step === V.GATE);
  V.display(sid);
  V.runLeftovers(sid);
  const r = V.complete(sid);
  assert.strictEqual(r.rc, 0, `rc 0: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), ["complete", "complete"], "both marks");
  assert.deepStrictEqual(V.F.raw(sid).events.filter((e) => e.step === V.GATE), gate, "the first mark is not written again");
  assert.strictEqual(nextStep(sid).action, "done", "next-step is done");
});
caseEnd();
