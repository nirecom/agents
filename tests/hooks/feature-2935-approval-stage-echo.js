"use strict";
// Tests: hooks/confirm-checkpoint.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: only the stage "the sentinel was asked for" lets an echo through, and the echo of a plan checks
// that the shown version is still the published one.
// TL3 gap (what this test does NOT catch):
// - the turns of a real claude session, and the approval dialog itself
// - a real forge answering gh pr view
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The other work is finished.";

caseBegin("T8-only-a-requested-sentinel-opens-the-dialog", "hooks/confirm-checkpoint.js");
each("T8", X.ALL, "only the line was asked for, the echo comes without showing it -> refused with the present line", async (m) => {
  const s = X.scene(m);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T8 setup");
  J.deniedWithLine(s, await X.echo(s), "T8 line not shown");
});
each("T8", X.ALL, "a notice turn comes between the request and the echo -> the dialog opens, and after its refusal the line shown leads to the sentinel again", async (m) => {
  const s = X.scene(m);
  await J.present(s, "T8 setup", X.cliLine(s));
  X.newTurn(s, "<task-notification>a background task finished</task-notification>");
  J.dialog(await X.echo(s), "T8 another turn");
  X.refuse(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T8 another turn, after the refusal");
});
each("T8", X.PLANS, "the shown plan is no longer published -> refused with the way to publish it again", async (m) => {
  const s = X.scene(m);
  await J.present(s, "T8 setup", X.cliLine(s));
  const ref = "refs/remotes/origin/main";
  const tip = X.commitOfPlans(s);
  X.PS.git(s.plansDir, ["update-ref", ref, `${tip}~1`]);
  try {
    const e = await X.echo(s);
    assert.ok(J.denies(e.checkpoint), `T8: expected confirm-checkpoint.js to refuse; ${J.showEcho(e)}`);
    assert.match(J.reasonOf(e.checkpoint), /plan-link/, `T8: the refusal does not name the command that publishes; ${J.showEcho(e)}`);
  } finally { X.PS.git(s.plansDir, ["update-ref", ref, tip]); }
});
caseEnd();

