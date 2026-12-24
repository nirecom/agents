"use strict";
// Tests: hooks/lib/presentation-version.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: which version a line names: the content decides, not the commit. The line of an older version is not
// enough, and the same content at another commit is.
// TL3 gap (what this test does NOT catch):
// - the line as a real claude turn writes it, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T4-line-of-another-version-continues-with-the-present-line", "hooks/lib/presentation-version.js");
each("T4", X.ALL, "the line of an older version (plan: older commit, PR: older head) -> the present line", async (m) => {
  const s = X.scene(m);
  const old = X.line(s);
  X.change(s);
  assert.notStrictEqual(X.line(s), old, "setup: the present line differs");
  J.continuesWithLine(s, await X.stop(s, old), "T4");
});
caseEnd();

caseBegin("T5-same-content-at-another-commit-is-the-present-version", "hooks/lib/presentation-version.js");
each("T5", X.PLANS, "a line whose commit differs but whose content is the same -> the sentinel", async (m) => {
  const s = X.scene(m);
  const old = X.line(s);
  X.scene("intent");
  assert.notStrictEqual(X.line(s), old, "setup: another plan moved origin/main");
  J.continuesWithSentinel(s, await X.stop(s, old), "T5");
});
caseEnd();
