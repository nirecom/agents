"use strict";
// Tests: hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: how far one version got decides the next move: the line was asked for, the sentinel was asked for,
// the dialog was reached. That stage alone limits the continues, and a new turn starts over.
// TL3 gap (what this test does NOT catch):
// - the turns of a real claude session, and the Stop hook continuing one of them several times
// - the approval dialog itself, and a real forge answering gh pr view
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The other work is finished.";

caseBegin("T9-the-stage-alone-limits-the-continues", "hooks/stop-confirm-plan-guard/ending.js");
each("T9", X.ALL, "another Stop hook already continued this turn, the present line -> the sentinel all the same", async (m) => {
  const s = X.scene(m);
  s.active = true;
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T9 stop_hook_active");
});
each("T9", X.ALL, "the line was asked for and comes in the same turn -> the sentinel, and the dialog opens", async (m) => {
  const s = X.scene(m);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T9 asked");
  await J.present(s, "T9 followed");
  J.dialog(await X.echo(s), "T9 followed");
});
each("T9", X.ALL, "the instructions of one turn ran out -> the next turn gets them again", async (m) => {
  const s = X.scene(m);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T9 first turn");
  J.notice(await X.stop(s, NO_LINE), "T9 spent");
  X.newTurn(s, "go on");
  J.continuesWithLine(s, await X.stop(s, NO_LINE), "T9 next turn");
});
caseEnd();
