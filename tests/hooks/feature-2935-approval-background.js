"use strict";
// Tests: hooks/lib/background-wait.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, background-wait, pm-review, approval, table-driven, scope:issue-specific
// #2935: a turn that waits for background work says so by the work still being open in the transcript, whichever
// turn launched it. Once the work is over, or when the approval is shown and ready, the turn is moved on.
// TL3 gap (what this test does NOT catch):
// - a real subagent or timer finishing, and Claude Code delivering its notice
// - work that ends without any notice (the turn then stays quiet until the next prompt)
// Closest-to-action mitigation: the entries copy the shape of real transcripts; the Stop hook runs as a process.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
after(() => { X.finish(); restore(); });

const NO_LINE = "The check is still running; I will go on when it reports.";

// waits(): the scenes of a turn that waits, each with the work it waits for.
const WAITS = {
  "the plan's audit subagent": { kind: "agent", make: () => { const s = X.planScene("outline", { noAudit: true }); X.armPlanAudit(s); return s; } },
  "the release audit subagent": { kind: "agent", make: () => { const s = X.prScene({ noAudit: true }); X.armPrAudit(s); return s; } },
  "the PM review timer": { kind: "bash", make: () => { const s = B.pmScene({ noAudit: true }); s.ask(); return s; } },
  "the CI monitor": { kind: "bash", make: () => X.prScene() },
};
caseBegin("E1-open-work-of-any-turn-is-a-wait", "hooks/lib/background-wait.js");
for (const [name, w] of Object.entries(WAITS)) {
  test(`E1 ${name}: open -> quiet in its own turn and in a later one; reported -> go on, then a notice`, async () => {
    const s = w.make();
    const task = B.launch(s, w.kind);
    J.quiet(await X.stop(s, NO_LINE), "E1 the same turn");
    X.newTurn(s, "how is it going?");
    J.quiet(await X.stop(s, NO_LINE), "E1 a later turn");
    B.notify(s, task);
    B.goesOn(s, await X.stop(s, "The work reported back."), "E2 after the notice");
    J.notice(await X.stop(s, "The work reported back."), "E2 still no line");
  });
}
caseEnd();

caseBegin("E2-finished-work-is-no-wait", "hooks/lib/background-wait.js");
test("E2 pr: the notice carries the task-id only -> go on", async () => {
  const s = X.prScene();
  B.notify(s, B.launch(s, "bash"), "task-id");
  B.goesOn(s, await X.stop(s, "The monitor finished."), "E2 task-id only");
});
test("E2 pr: one of two launches reported -> quiet; the other one stopped -> go on", async () => {
  const s = X.prScene();
  const first = B.launch(s, "agent");
  const second = B.launch(s, "bash");
  B.notify(s, first);
  J.quiet(await X.stop(s, NO_LINE), "E2 the other one is open");
  B.stopTask(s, second);
  B.goesOn(s, await X.stop(s, "I stopped the monitor."), "E2 after TaskStop");
});
test("E4 pr: the PM's OK is recorded and the timer stopped, no line -> go on", async () => {
  const s = B.pmScene({ noAudit: true });
  s.ask();
  const timer = B.launch(s, "bash");
  X.newTurn(s, "the PM answered");
  s.ok();
  B.stopTask(s, timer);
  B.goesOn(s, await X.stop(s, "The PM agreed."), "E4");
});
caseEnd();

caseBegin("E3-open-work-does-not-hold-an-approval-that-is-ready-and-shown", "hooks/stop-confirm-plan-guard/ending.js");
J.each("E3", ["outline", "pr"], "ready, the line shown, a server still running -> the echo", async (m) => {
  const s = X.scene(m);
  B.launch(s, "bash");
  X.newTurn(s, "go on");
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "E3");
});
test("E3 pr: the audit runs in an open subagent, the line shown -> quiet, no echo yet", async () => {
  const s = X.prScene({ noAudit: true });
  X.armPrAudit(s);
  B.launch(s, "agent");
  J.quiet(await X.stop(s, X.line(s)), "E3 not ready");
});
caseEnd();

caseBegin("E5-an-audit-open-only-in-the-state-is-no-wait", "hooks/stop-confirm-plan-guard/ending.js");
J.each("E5", ["outline", "pr"], "the state says the audit runs, the transcript has no open work -> go on", async (m) => {
  const s = X.scene(m, { noAudit: true });
  (m === "pr" ? X.armPrAudit : X.armPlanAudit)(s);
  B.goesOn(s, await X.stop(s, NO_LINE), "E5");
});
caseEnd();
