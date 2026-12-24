"use strict";
// Tests: hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: every instruction of the Stop hook runs out within the turn and becomes a notice with the present line.
// A failure around the hook: feature-2935-approval-stop-fault.js; an unreadable turn id: -unread-turn.js.
// TL3 gap (what this test does NOT catch):
// - a real claude turn ignoring the Stop block until the instructions ran out
// - the notice as VS Code and the terminal show it, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The background task finished; nothing else changed.";

caseBegin("T9-spent-instructions-end-in-a-notice", "hooks/stop-confirm-plan-guard/ending.js");
each("T9", X.ALL, "the line was asked for and did not come -> a notice with the present line", async (m) => {
  const s = X.scene(m);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T9 first");
  J.spentNotice(s, await X.stop(s, NO_LINE), "T9 second");
});
each("T9", X.ALL, "the sentinel was asked for and did not come -> a notice with the present line", async (m) => {
  const s = X.scene(m);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T9 first");
  J.spentNotice(s, await X.stop(s, X.line(s)), "T9 second");
});
caseEnd();
