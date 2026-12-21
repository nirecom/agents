"use strict";
// Tests: hooks/confirm-checkpoint.js, hooks/workflow-mark/confirm-approval-handler.js, hooks/workflow-mark/user-verified-handler.js
// Tags: TL2, hooks, stop-hook, confirm-gate, user-verified, approval, workflow-off, table-driven, scope:issue-specific
// #2935: what an approval leaves behind: a later Stop does not ask for the same approval twice, and an echo
// under a suspended workflow leaves no stage that would silence the guard once it is back on.
// TL3 gap (what this test does NOT catch):
// - a real claude turn, and the approval dialog itself
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The other work is finished.";
// approveNow(s): PostToolUse of the allowed echo, which must record one more approval.
async function approveNow(s, what) {
  const before = X.approvalsOf(s);
  const r = await X.mark(s);
  assert.strictEqual(X.approvalsOf(s), before + 1, `${what}: the approval is not recorded; ${J.show(r)}`);
}
const offFile = (s) => path.join(X.wf().getSessionStateDir(s.sid), `${s.sid}.workflow-off`);
const suspend = (s) => { fs.mkdirSync(path.dirname(offFile(s)), { recursive: true }); fs.writeFileSync(offFile(s), ""); };
const resume = (s) => fs.unlinkSync(offFile(s));

caseBegin("T27-an-approved-pr-is-not-presented-twice", "hooks/workflow-mark/user-verified-handler.js");
test("T27 pr: approved and nothing moved -> no second presentation before the delivery", async () => {
  const s = X.prScene();
  await J.reachDialog(s, "T27 setup");
  await approveNow(s, "T27");
  X.newTurn(s, "go on");
  await J.quietBoth(s, "T27 approved head", NO_LINE);
});
caseEnd();

caseBegin("T32-a-suspended-echo-leaves-no-stage-behind", "hooks/confirm-checkpoint.js");
each("T32", X.ALL, "the echo opened the dialog under WORKFLOW_OFF, then it is back on in the same turn -> the sentinel", async (m) => {
  const s = X.scene(m);
  suspend(s);
  J.opens(await X.echo(s), "T32 suspended");
  resume(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T32 back on");
});
caseEnd();

// The presentation state plays no part in recording a plan's approval.
caseBegin("T27-the-plan-approval-is-recorded-as-before", "hooks/workflow-mark/confirm-approval-handler.js");
each("T27", X.PLANS, "control: no presentation state -> the approval is recorded", (m) => approveNow(X.planScene(m), "T27 no state"));
each("T27", X.PLANS, "control: the dialog was reached, the file changed, then WORKFLOW_OFF -> the approval is recorded", async (m) => {
  const s = X.planScene(m);
  await J.reachDialog(s, "T27 setup");
  fs.writeFileSync(s.file, X.body(m, s.sid, "changed under the dialog"));
  suspend(s);
  await approveNow(s, "T27 suspended");
});
caseEnd();
