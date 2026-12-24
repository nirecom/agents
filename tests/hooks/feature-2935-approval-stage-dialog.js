"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: the stage "the dialog was reached" belongs to one version: a second echo of it in the same turn is told
// to end the turn. An echo in a new turn: feature-2935-approval-stage-next-turn.js; a new version: -stage-new-version.js.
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
each("T11", X.ALL, "the dialog was reached, the same echo again -> refused, told to end the turn", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  J.toldToEndTheTurn(await X.echo(s), "T11 second echo");
});
caseEnd();
