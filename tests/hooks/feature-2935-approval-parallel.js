"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, parallel, approval, scope:issue-specific
// #2935: one version opens one dialog however many echoes ask for it.
// TL3 gap (what this test does NOT catch):
// - Claude Code issuing two echoes of one message itself
// - the dialogs as VS Code and the terminal show them
// Closest-to-action mitigation: the echoes run in parallel as processes on one input; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T20-two-parallel-echoes-open-one-dialog", "hooks/lib/presentation-state.js");
each("T20", X.ALL, "the same echo twice in parallel -> one dialog, one refusal", async (m) => {
  const s = X.scene(m);
  await J.present(s, "T20 setup", X.cliLine(s));
  const es = await Promise.all([X.echo(s), X.echo(s)]);
  assert.strictEqual(es.filter(J.isDialog).length, 1, `T20: exactly one dialog; ${es.map(J.showEcho).join(" || ")}`);
  assert.strictEqual(es.filter((e) => J.denies(e.checkpoint)).length, 1, `T20: the other is refused; ${es.map(J.showEcho).join(" || ")}`);
});
caseEnd();
