"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, waiting, table-driven, scope:issue-specific
// #2935: once the echo reached the dialog, the Stop hook waits for the user and says nothing, in that turn
// and in the next one.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog staying open in the terminal and in VS Code while the turn goes on
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T11-dialog-reached-the-stop-hook-waits-for-the-user", "hooks/lib/presentation-state.js");
each("T11", X.ALL, "the dialog was reached, the line again in the same turn -> wait", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  J.quiet(await X.stop(s, X.cliLine(s)), "T11 same turn");
});
each("T11", X.ALL, "the dialog was reached, the next turn has no line -> wait", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  X.newTurn(s, "one question before I decide");
  J.quiet(await X.stop(s, "Here is the answer to your question."), "T11 next turn");
});
caseEnd();
