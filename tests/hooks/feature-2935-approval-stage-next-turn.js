"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: the stage "the dialog was reached" outlives its turn: an echo in a new turn without the line shown is
// told to end the turn.
// TL3 gap (what this test does NOT catch):
// - the turns of a real claude session, the approval dialog itself, and a real forge answering gh pr view
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T11-the-reached-dialog-belongs-to-one-version", "hooks/lib/presentation-state.js");
each("T11", X.ALL, "the dialog was reached, a new turn echoes without showing the line -> refused, told to end the turn", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  X.newTurn(s, "go on");
  J.toldToEndTheTurn(await X.echo(s), "T11 echo in a new turn");
});
caseEnd();
