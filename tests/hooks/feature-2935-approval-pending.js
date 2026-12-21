"use strict";
// Tests: hooks/lib/presentation-pending.js, hooks/stop-confirm-plan-guard.js
// Tags: TL2, hooks, stop-hook, confirm-gate, user-verified, approval, waiting, table-driven, scope:issue-specific
// #2935: which step waits for an approval: the first one without a standing approval, unless a delivery fact
// or a missing workflow state says that none does. A paused session judges that member's line only.
// TL3 gap (what this test does NOT catch):
// - the real merge that writes the delivery reset
// - a real claude turn, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The other work is finished.";
const settle = (s, step, status) => X.io().appendEvents(s.sid, [{ kind: "step_status", step, status,
  provenance: "observed", origin: "session-inherit" }], { origin: "session-inherit" });

// as(s, member) -> the same session looked at as an earlier plan member of it.
const as = (s, member) => Object.assign({}, s, { kind: "plan", member, rel: `${s.sid}-${member}.md`, file: path.join(s.plansDir, `${s.sid}-${member}.md`) });
caseBegin("T16-the-first-step-without-a-standing-approval-decides", "hooks/lib/presentation-pending.js");
each("T16", ["outline", "detail", "pr"], "an approved intent changed while a later member waits -> the intent is presented first", async (m) => {
  const s = X.scene(m);
  const intent = as(s, "intent");
  if (m === "pr") {
    fs.writeFileSync(intent.file, X.body("intent", s.sid, "changed later"));
    X.settlePlanAudit(intent);
  } else X.change(intent, "changed later");
  J.continuesWithLine(intent, await X.stop(s, NO_LINE), "T16 intent first");
});
for (const [m, step] of [["detail", "research"], ["pr", "run_tests"]]) {
  test(`T16 ${m}: ${step} before it is not complete -> no continue`, async () => {
    const s = X.scene(m);
    settle(s, step, "pending");
    await J.quietBoth(s, `T16 ${step}`, NO_LINE);
  });
}
caseEnd();

// Each scene also shows the line of its open PR, so only the named fact keeps the Stop hook quiet.
const NOT_WAITING = {
  "a push to the default branch reset the approval, the merge is not recorded yet": (s) => X.annotate(s, "user_verification", "reset_reason", "post-push"),
  "the merge is recorded, the approval carries no reset": (s) => settle(s, "merge_to_main", "complete"),
  "a planning-only session (WF-META)": (s) => X.wf().setDeliverableType(s.sid, "wf-meta"),
  "a bootstrap push": (s) => X.annotate(s, "push_branch", "decision", "bootstrap"),
};
caseBegin("T19-each-delivery-fact-alone-keeps-the-stop-hook-quiet", "hooks/lib/presentation-pending.js");
for (const [name, set] of Object.entries(NOT_WAITING)) {
  test(`T19 pr: ${name} -> no continue`, async () => {
    const s = X.prScene();
    set(s);
    await J.quietBoth(s, `T19 ${name}`, NO_LINE);
  });
}
caseEnd();

caseBegin("T10-a-workflow-state-that-cannot-be-read-is-not-the-same-as-none", "hooks/stop-confirm-plan-guard.js");
each("T10", ["intent", "pr"], "the workflow state file is broken -> a notice", async (m) => {
  const s = X.scene(m);
  fs.writeFileSync(X.io().getStatePath(s.sid), "{ broken");
  J.notice(await X.stop(s, X.line(s)), "T10 workflow state");
});
each("T10", ["intent", "pr"], "the session has no workflow state -> quiet", async (m) => {
  const s = X.scene(m);
  fs.unlinkSync(X.io().getStatePath(s.sid));
  await J.quietBoth(s, "T10 no workflow state", NO_LINE);
});
caseEnd();

const ANOTHER = { intent: "detail", outline: "intent", detail: "intent", pr: "detail" };
caseBegin("T33-a-paused-session-judges-the-waiting-member-s-line-only", "hooks/stop-confirm-plan-guard.js");
each("T33", X.ALL, "NEXT_STEP_PAUSE, only another member's line -> quiet", async (m) => {
  const s = X.scene(m);
  X.pause(s);
  J.quiet(await X.stop(s, X.line(s).replace(/^\w+:/, `${ANOTHER[m]}:`)), "T33 another member");
});
each("T33", X.ALL, "NEXT_STEP_PAUSE, an older line of the waiting member -> the present line", async (m) => {
  const s = X.scene(m);
  const old = X.line(s);
  X.change(s);
  X.pause(s);
  J.continuesWithLine(s, await X.stop(s, old), "T33 older line");
});
caseEnd();
