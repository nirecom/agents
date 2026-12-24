"use strict";
// Tests: hooks/lib/presentation-pending.js, hooks/stop-confirm-plan-guard.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, pr-link, approval, table-driven, dup-group-keep:time-hard-limit, scope:issue-specific
// #2935: a turn that ends while an approval is awaited is always moved on: an approval that is ready and shown is
// asked for its echo, any other one goes on with its procedure. A BLOCK the user decides on is no such wait.
// TL3 gap (what this test does NOT catch):
// - a real claude turn following the instruction through the skill to the dialog
// Closest-to-action mitigation: the registered Stop hook runs as a process on real git repos and the real audit state.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The work so far is finished. Shall I go on?";

caseBegin("A1-an-approval-never-shown-goes-on-to-its-dialog", "hooks/lib/presentation-pending.js");
each("A1", X.ALL, "ready, no line in the turn, never shown before -> go on; then the line -> the echo", async (m) => {
  const s = X.scene(m);
  B.goesOn(s, await X.stop(s, NO_LINE), "A1 no line");
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "A1 then the line");
});
test("A1 pr: the instruction to go on is given once per turn, the second time it is a notice without the URL", async () => {
  const s = X.prScene();
  B.goesOn(s, await X.stop(s, NO_LINE), "A1 first");
  const r = await X.stop(s, NO_LINE);
  J.notice(r, "A1 second");
  B.noUrl(J.noteOf(r), "A1 second");
});
caseEnd();

caseBegin("A2-an-unaudited-approval-goes-on-with-its-procedure", "hooks/stop-confirm-plan-guard/ending.js");
each("A2", X.ALL, "the audit has not run, no line -> go on with the procedure", async (m) => {
  const s = X.scene(m, { noAudit: true });
  B.goesOn(s, await X.stop(s, NO_LINE), "A2");
});
each("A3", X.ALL, "the audit has not run, the line shown -> go on with the procedure, never the echo", async (m) => {
  const s = X.scene(m, { noAudit: true });
  B.goesOn(s, await X.stop(s, X.line(s)), "A3 the line");
});
caseEnd();

// blockedPlan(m, rounds): that many audit rounds ended in BLOCK, the plan revised after each but the last.
function blockedPlan(m, rounds, state) {
  const audit = require("../lib/pre-confirm-audit-settle");
  const step = X.MEMBERS[m].step;
  const s = X.planScene(m, { noAudit: true });
  for (let i = 0; i < rounds; i += 1) {
    if (i) { fs.writeFileSync(s.file, X.body(m, s.sid, `revision ${i}`)); X.publish(s); }
    // armStage counts the rounds against the cap, as the gate does.
    X.inScene(s, () => audit.finalize(s.sid, X.hook("lib/pre-confirm-audit").armStage(s.sid, step).audit_run_id, "BLOCK"));
  }
  if (state === "cap-reached") { fs.writeFileSync(s.file, X.body(m, s.sid, "after the last round")); X.publish(s); }
  const judged = X.inScene(s, () => X.hook("lib/pre-confirm-audit").judgeStage(s.sid, step));
  assert.strictEqual(judged.state, state, `setup: ${JSON.stringify(judged)}`);
  return s;
}
const BLOCKS = {
  "the release audit holds (BLOCK)": () => { const s = X.prScene({ noAudit: true }); X.settlePrAudit(s, "BLOCK"); return s; },
  "the plan audit is settled as BLOCK": () => blockedPlan("outline", 1, "settled-block"),
  "the plan audit reached its cap": () => blockedPlan("detail", 3, "cap-reached"),
};
caseBegin("A5-a-block-the-user-decides-on-is-left-alone", "hooks/lib/presentation-pending.js");
for (const [name, make] of Object.entries(BLOCKS)) {
  test(`A5 ${name} -> this hook says nothing, with and without the line`, () => J.quietBoth(make(), "A5", NO_LINE));
}
caseEnd();

caseBegin("A6-an-unreadable-release-audit-input-is-a-notice", "hooks/lib/presentation-pending.js");
test("A6 pr: a plan artifact cannot be read, so the audit cannot be judged -> a notice, no echo and no URL", async () => {
  const s = X.prScene();
  const file = path.join(s.plansDir, `${s.sid}-detail.md`);
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file);
  const judged = X.inScene(s, () => X.hook("workflow-gate/user-verified-audit").judgeUserVerifiedAudit(s.sid, s.cwd));
  assert.strictEqual(judged.action, "unreadable", `setup: ${JSON.stringify(judged)}`);
  const r = await X.stop(s, NO_LINE);
  J.notice(r, "A6");
  B.noUrl(J.noteOf(r), "A6");
});
caseEnd();

caseBegin("A7-a-pause-and-a-missing-plan-stay-quiet", "hooks/stop-confirm-plan-guard/ending.js");
each("A7", ["outline", "pr"], "the audit has not run, NEXT_STEP_PAUSE, no line -> quiet", async (m) => {
  const s = X.scene(m, { noAudit: true });
  X.pause(s);
  J.quiet(await X.stop(s, NO_LINE), "A7 paused");
});
test("A7 outline: the plan file does not exist yet -> quiet", async () => {
  const s = X.planScene("outline", { noFile: true });
  J.quiet(await X.stop(s, NO_LINE), "A7 no file");
});
caseEnd();
