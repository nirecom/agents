"use strict";
// Tests: hooks/lib/presentation-pending.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, waiting, workflow-off, table-driven, scope:issue-specific
// #2935: a suspended workflow (WORKFLOW_OFF, workflow abort) asks for nothing at the Stop, yet its echo still
// opens the dialog and the approval is still recorded, whatever state an older version left.
// TL3 gap (what this test does NOT catch):
// - the dialog a suspended session opens in the terminal and in VS Code
// Closest-to-action mitigation: the hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const SUSPEND = {
  "WORKFLOW_OFF": (s) => {
    const dir = X.wf().getSessionStateDir(s.sid);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${s.sid}.workflow-off`), "");
  },
  "workflow abort": (s) => X.inScene(s, () =>
    X.hook("workflow-state/workflow-abort.js").recordWorkflowAborted(s.sid, { reason: "fixture abort", origin: "abort-sentinel" })),
};
caseBegin("T32-a-suspended-workflow-asks-nothing-and-still-records-the-approval", "hooks/lib/presentation-pending.js");
for (const [name, suspend] of Object.entries(SUSPEND)) {
  for (const stale of [false, true]) {
    each("T32", X.ALL, `${name}${stale ? ", a state of an older version left" : ""} -> quiet, the echo opens the dialog, the approval is recorded`, async (m) => {
      const s = X.scene(m);
      if (stale) {
        await J.present(s, "T32 setup", X.cliLine(s));
        X.change(s);
        X.newTurn(s);
      }
      suspend(s);
      J.quiet(await X.stop(s, X.line(s)), "T32");
      const before = X.approvalsOf(s);
      J.opens(await X.echo(s), "T32");
      const r = await X.mark(s);
      assert.strictEqual(X.approvalsOf(s), before + 1, `T32: the approval is not recorded; ${J.show(r)}`);
    });
  }
}
caseEnd();
