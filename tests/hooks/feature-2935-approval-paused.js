"use strict";
// Tests: hooks/stop-confirm-plan-guard.js
// Tags: TL2, hooks, stop-hook, confirm-gate, approval, waiting, table-driven, scope:issue-specific
// #2935: a session paused with NEXT_STEP_PAUSE is spoken to only when the present line is shown.
// TL3 gap (what this test does NOT catch):
// - a real wait on a PM or a reviewer, and what VS Code shows while the turn is closed
// Closest-to-action mitigation: the hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "Nothing to show yet; waiting.";

caseBegin("T33-a-paused-session-speaks-only-when-the-line-is-shown", "hooks/stop-confirm-plan-guard.js");
each("T33", X.ALL, "NEXT_STEP_PAUSE, no line -> quiet", async (m) => {
  const s = X.scene(m);
  X.pause(s);
  J.quiet(await X.stop(s, NO_LINE), "T33 no line");
});
each("T33", X.ALL, "NEXT_STEP_PAUSE, the present line -> the sentinel", async (m) => {
  const s = X.scene(m);
  X.pause(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T33 the line");
});
caseEnd();
