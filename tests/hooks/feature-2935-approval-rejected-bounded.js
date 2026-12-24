"use strict";
// Tests: hooks/lib/presentation-state.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: after the user refused the approval dialog, each stage is asked for once in the turn and then becomes a
// notice, also when the turn id cannot be read.
// TL3 gap (what this test does NOT catch):
// - the real dialog being refused with a comment, and Claude Code writing its result to the transcript
// Closest-to-action mitigation: the tool results copy the shape of real transcripts; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const { each } = J;
after(() => { X.finish(); restore(); });

const ANSWERED = "The second section covers the failure cases.";

caseBegin("B3-each-stage-is-asked-for-once-after-a-refusal", "hooks/stop-confirm-plan-guard/ending.js");
each("B3", X.ALL, "refused, no line -> go on; the line -> the echo; the same again -> a notice", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "B3 setup");
  B.reject(s);
  B.goesOn(s, await X.stop(s, ANSWERED), "B3 no line");
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B3 the line");
  J.notice(await X.stop(s, X.line(s)), "B3 the echo did not come");
});
test("B3 outline: refused, no line twice -> go on once, then a notice", async () => {
  const s = X.scene("outline");
  await J.reachDialog(s, "B3 setup");
  B.reject(s);
  B.goesOn(s, await X.stop(s, ANSWERED), "B3 first");
  J.notice(await X.stop(s, ANSWERED), "B3 second");
});
caseEnd();

const unreadTurn = (s) => X.PS.writePromptTurnFile(s.sid, "{ broken");
caseBegin("B6-an-unreadable-turn-id-keeps-the-same-rule", "hooks/stop-confirm-plan-guard/ending.js");
each("B6", ["outline", "pr"], "the turn id cannot be read, a continued Stop: no refusal -> a notice; the user refused -> a continue, then a notice", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  await J.reachDialog(s, "B6 setup");
  J.notice(await X.stop(s, X.line(s)), "B6 no refusal");
  B.reject(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B6 refused");
  J.notice(await X.stop(s, X.line(s)), "B6 the same stage again");
});
caseEnd();
