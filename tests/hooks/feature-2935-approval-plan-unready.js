"use strict";
// Tests: hooks/lib/presentation-pending.js, hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, approval, waiting, table-driven, scope:issue-specific
// #2935: a plan that cannot be approved yet. Where no plan is written the Stop hook says nothing; a plan whose
// audit is not settled goes on with its procedure and is never asked for the sentinel.
// TL3 gap (what this test does NOT catch):
// - a real wait on a PM or a reviewer, and what VS Code shows while the turn is closed
// Closest-to-action mitigation: the hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const P = require("./feature-3144-pm-review-writer/fixture");
const PM = P.make(X.PS.TMP);
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "Nothing to show yet; waiting.";

const UNREADY_PLAN = {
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
caseBegin("T34-a-plan-not-yet-written-is-quiet", "hooks/lib/presentation-pending.js");
each("T34", X.PLANS, "the plan file does not exist yet -> quiet", async (m) => {
  J.quiet(await X.stop(X.planScene(m, { noFile: true }), NO_LINE), "T34");
});
caseEnd();

// The transcript of these scenes holds no open background work, so nothing would come to wake the turn.
caseBegin("T34-a-plan-that-cannot-be-approved-yet-goes-on-with-its-procedure", "hooks/stop-confirm-plan-guard/ending.js");
for (const [name, make] of Object.entries(UNREADY_PLAN)) {
  each("T34", X.PLANS, `${name}, no line -> a continue to the plan's procedure`, async (m) => {
    const s = make(m);
    B.goesOn(s, await X.stop(s, NO_LINE), "T34");
  });
}
caseEnd();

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
