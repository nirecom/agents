"use strict";
// Tests: hooks/lib/plan-link-turn-check.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: a message with several lines of one member: the present line among older ones is enough, in any order.
// TL3 gap (what this test does NOT catch):
// - the lines as a real claude turn writes them, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T4-one-present-line-among-older-ones-is-enough", "hooks/lib/plan-link-turn-check.js");
for (const order of ["older first", "present first"]) {
  each("T4", X.ALL, `an older line and the present line, ${order} -> the sentinel`, async (m) => {
    const s = X.scene(m);
    const lines = [X.line(s)];
    X.change(s);
    lines.push(X.line(s));
    if (order === "present first") lines.reverse();
    J.continuesWithSentinel(s, await X.stop(s, lines.join("\n\n")), `T4 ${order}`);
  });
}
caseEnd();
