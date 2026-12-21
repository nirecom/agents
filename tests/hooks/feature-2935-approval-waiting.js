"use strict";
// Tests: hooks/lib/presentation-pending.js, hooks/stop-confirm-plan-guard.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, user-verified, approval, waiting, table-driven, scope:issue-specific
// #2935: where nothing can be approved yet, or no approval is asked for at all, the Stop hook says
// nothing. Each quiet scene differs in one condition from a scene that continues (the controls below).
// TL3 gap (what this test does NOT catch):
// - a real wait on a PM or a reviewer, and what VS Code shows while the turn is closed
// Closest-to-action mitigation: the hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const P = require("./feature-3144-pm-review-writer/fixture");
const PM = P.make(X.PS.TMP);
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "Nothing to show yet; waiting.";

caseBegin("T19-deliveries-without-a-pending-approval-do-not-continue", "hooks/lib/presentation-pending.js");
for (const kind of ["post-merge", "post-push"]) {
  test(`T19 pr: approved and delivered (${kind} reset) -> no continue`, async () => {
    const s = X.prScene();
    await J.reachDialog(s, "T19 setup");
    await X.mark(s);
    assert.strictEqual(X.approvalsOf(s), 1, "setup: the approval is recorded");
    X.inScene(s, () => X.hook("workflow-state/delivery-settle.js").settleMergeToMain(s.sid, { kind }));
    X.newTurn(s);
    await J.quietBoth(s, `T19 ${kind}`, NO_LINE);
  });
}
test("T19 pr: direct push -> no continue", () => J.quietBoth(X.prScene({ profile: { deliveryPath: "direct" } }), "T19 direct", NO_LINE));
test("T19 pr: merged on the web by the user (AUTO_MERGE_PR=off) -> no continue", () =>
  J.quietBoth(X.prScene({ profile: { autoMergePr: "off" }, conf: { AUTO_MERGE_PR: "off" } }), "T19 web merge", NO_LINE));
each("T19", ["outline", "detail"], "its CONFIRM gate is off -> no continue", (m) =>
  J.quietBoth(X.planScene(m, { conf: { [`CONFIRM_${m.toUpperCase()}`]: "off" } }), "T19 gate off", NO_LINE));
// The intent approval has no off switch, so CONFIRM_INTENT=off changes nothing.
test("T19 intent: CONFIRM_INTENT=off -> still a continue", async () => {
  const s = X.planScene("intent", { conf: { CONFIRM_INTENT: "off" } });
  J.continuesWithLine(s, await X.stop(s, NO_LINE), "T19 intent off");
});
each("T19", X.ALL, "control: the same scene with its gate on and an open PR -> a continue", async (m) => {
  const s = X.scene(m);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T19 control");
});
caseEnd();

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

const UNREADY_PLAN = {
  "the plan file does not exist yet": (m) => X.planScene(m, { noFile: true }),
  "its audit has not run": (m) => X.planScene(m, { noAudit: true }),
  "its audit is running": (m) => { const s = X.planScene(m, { noAudit: true }); X.armPlanAudit(s); return s; },
  "its audit waits for the PM's answer": (m) => {
    const s = X.planScene(m, { noAudit: true });
    const run = X.armPlanAudit(s);
    X.inScene(s, () => PM.dest(s.sid, run, PM.pm("pm-a").session_id));
    return s;
  },
  "the step is in_progress and a reviewer works": (m) => {
    const s = X.planScene(m, { noAudit: true });
    X.wf().markStep(s.sid, X.MEMBERS[m].step, "in_progress");
    assert.strictEqual(X.stepOf(s, X.MEMBERS[m].step).status, "in_progress", "setup: the step is in_progress");
    return s;
  },
};
caseBegin("T34-a-plan-that-cannot-be-approved-yet-is-quiet", "hooks/lib/presentation-pending.js");
for (const [name, make] of Object.entries(UNREADY_PLAN)) {
  each("T34", X.PLANS, `${name} -> quiet`, async (m) => {
    J.quiet(await X.stop(make(m), NO_LINE), "T34");
  });
}
caseEnd();

// The same plan without its audit is quiet above, where the turn shows no line.
caseBegin("T34-a-plan-shown-before-its-audit-is-moved-on-to-the-gate", "hooks/stop-confirm-plan-guard/ending.js");
each("T34", X.PLANS, "its audit has not run, the line shown -> one continue to the gate, not the sentinel, then a notice", async (m) => {
  const s = X.planScene(m, { noAudit: true });
  const r = await X.stop(s, X.line(s));
  J.continues(r, "T34 shown");
  assert.match(J.reasonOf(r), /bin\/workflow\/next-step" --gate/, `T34: the continue does not name the gate command; ${J.show(r)}`);
  assert.ok(!J.sentinelIn(s, J.reasonOf(r)), `T34: the sentinel must not be asked for before the audit; ${J.show(r)}`);
  J.notice(await X.stop(s, X.line(s)), "T34 shown again");
});
caseEnd();
