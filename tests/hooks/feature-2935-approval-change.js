"use strict";
// Tests: hooks/lib/presentation-pending.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, approval, table-driven, scope:issue-specific
// #2935: a plan's approval stands for the version the dialog showed. When its body changes after the approval,
// the new version is presented again. Before it: feature-2935-approval-change-before.js.
// TL3 gap (what this test does NOT catch):
// - a real claude turn doing the presentation it is told to do, and the dialog itself
// Closest-to-action mitigation: every hook runs as a process on real git repos, the pushes are real git pushes.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
after(() => { X.finish(); restore(); });

const NO_LINE = "The follow-up work is finished.";
const each = (id, members, what, fn) => { for (const m of members) test(`${id} ${m}: ${what}`, () => fn(m)); };

// approve(s): the whole ordinary way: presented, the dialog allowed, the approval recorded.
async function approve(s) {
  await J.reachDialog(s, "setup");
  const before = X.approvalsOf(s);
  await X.mark(s);
  assert.strictEqual(X.approvalsOf(s), before + 1, "setup: the approval is recorded");
  X.newTurn(s, "go on");
}

caseBegin("T16-a-change-after-the-approval-is-presented-again", "hooks/lib/presentation-pending.js");
each("T16", X.PLANS, "approved, then changed -> presented again; a refused dialog leaves it to be presented again, not approved", async (m) => {
  const s = X.scene(m);
  await approve(s);
  X.change(s, "changed after the approval");
  J.continuesWithLine(s, await X.stop(s, NO_LINE), "T16 changed");
  await J.present(s, "T16 again");
  J.dialog(await X.echo(s), "T16 again");
  X.refuse(s, "refused");
  J.continuesWithLine(s, await X.stop(s, "The approval was refused; waiting."), "T16 after the refusal");
  X.newTurn(s, "what changed?");
  J.continuesWithLine(s, await X.stop(s, "Only one section changed."), "T16 next turn without the line");
  X.newTurn(s, "show it again");
  await J.present(s, "T16 presented after the refusal");
});
caseEnd();

caseBegin("T17-issues-only-change-keeps-the-approval", "hooks/lib/presentation-pending.js");
each("T17", X.PLANS, "approved, then only ## Issues changes -> no continue", async (m) => {
  const s = X.scene(m);
  await approve(s);
  fs.writeFileSync(s.file, `${fs.readFileSync(s.file, "utf8")}\n## Issues\n\n- example/demo#1 added after the approval\n`);
  X.publish(s);
  X.settlePlanAudit(s);
  J.quiet(await X.stop(s, NO_LINE), "T17");
});
caseEnd();
