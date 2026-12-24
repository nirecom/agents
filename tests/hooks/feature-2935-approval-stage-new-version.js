"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: the stage "the dialog was reached" belongs to one version: a new version starts over with its own presentation.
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

const NO_LINE = "The other work is finished.";

caseBegin("T11-the-reached-dialog-belongs-to-one-version", "hooks/lib/presentation-state.js");
each("T11", X.ALL, "the dialog was reached, then the content changes in the same turn -> the new version is presented", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "T11 setup");
  X.change(s);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T11 new version");
  await J.present(s, "T11 new version");
  J.dialog(await X.echo(s), "T11 new version");
});
caseEnd();
