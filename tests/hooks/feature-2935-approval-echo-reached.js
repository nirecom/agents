"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, waiting, parallel, table-driven, scope:issue-specific
// #2935: the stage "the dialog was reached" is no end: without the user's answer in the transcript the turn ends in a
// notice, a later turn goes on to the approval, and the record can go back from it, still opening one dialog at a time.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog staying open in the terminal and in VS Code while the turn goes on
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T11-dialog-reached-is-no-silent-end", "hooks/lib/presentation-state.js");
each("T11", X.ALL, "the dialog was reached, the line again in the same turn without the user's answer -> a notice", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  J.notice(await X.stop(s, X.line(s)), "T11 same turn");
});
each("T11", X.ALL, "the dialog was reached, the next turn has no line -> go on with the procedure", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  X.newTurn(s, "one question before I decide");
  B.goesOn(s, await X.stop(s, "Here is the answer to your question."), "T11 next turn");
});
caseEnd();

// [from, to, answer]: within one version and one turn only the reached dialog can go back.
const PS = X.hook("lib/presentation-state");
const { PRESENT_ASKED, SENTINEL_ASKED, DIALOG_REACHED } = PS.STAGES;
const MOVES = [
  [DIALOG_REACHED, SENTINEL_ASKED, "advanced"], [DIALOG_REACHED, PRESENT_ASKED, "advanced"], [DIALOG_REACHED, DIALOG_REACHED, "already"],
  [SENTINEL_ASKED, PRESENT_ASKED, "already"], [SENTINEL_ASKED, SENTINEL_ASKED, "already"], [PRESENT_ASKED, PRESENT_ASKED, "already"],
  [PRESENT_ASKED, SENTINEL_ASKED, "advanced"], [SENTINEL_ASKED, DIALOG_REACHED, "advanced"], [PRESENT_ASKED, DIALOG_REACHED, "advanced"],
];
caseBegin("C1-only-the-reached-dialog-can-go-back", "hooks/lib/presentation-state.js");
for (const [from, to, want] of MOVES) {
  test(`C1 ${from} -> ${to}: ${want}`, () => {
    const sid = crypto.randomUUID();
    const at = (stage) => ({ version: "v1", turnId: "turn-1", stage });
    assert.strictEqual(PS.advance(sid, "outline", at(from)), "advanced", "C1 setup");
    assert.strictEqual(PS.advance(sid, "outline", at(to)), want);
    assert.strictEqual(PS.readState(sid, "outline").state.stage, want === "advanced" ? to : from, "C1: the recorded stage");
  });
}
caseEnd();

caseBegin("C2-parallel-echoes-open-one-dialog-after-going-back", "hooks/lib/presentation-state.js");
each("C2", ["outline", "pr"], "the user rejected, asked again, the same echo twice in parallel -> one dialog, one refusal", async (m) => {
  const s = X.scene(m);
  await J.present(s, "C2 setup", X.line(s));
  J.dialog(await X.echo(s), "C2 setup");
  B.reject(s);
  await J.present(s, "C2 after the rejection", X.line(s));
  const es = await Promise.all([X.echo(s), X.echo(s)]);
  assert.strictEqual(es.filter(J.isDialog).length, 1, `C2: exactly one dialog; ${es.map(J.showEcho).join(" || ")}`);
  assert.strictEqual(es.filter((e) => J.denies(e.checkpoint)).length, 1, `C2: the other is refused; ${es.map(J.showEcho).join(" || ")}`);
});
caseEnd();
