"use strict";
// Tests: hooks/lib/stop-block-priority.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, stop-priority, supervisor-guard, c4, jev, parallel, approval, scope:issue-specific
// #2935: while an approval is awaited (being prepared, or its dialog reached in an earlier turn) one Stop gives
// one instruction, the confirm guard's; while background work is open it gives none, and nobody else blocks.
// TL3 gap (what this test does NOT catch):
// - Claude Code running the Stop hooks of one turn itself, choosing among their blocks, and the turn going on
// - the dialog as VS Code and the terminal show it
// Closest-to-action mitigation: the hooks of one Stop run in parallel as processes on one input; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const JV = require("./feature-2461-jev/fixture");
const mock = JV.startMock(path.join(X.PS.TMP, "jev-mock"));
const { OTHERS, sceneFor, trustedTurn } = X.rivals(JV, mock);
const { each } = J;
after(() => { mock.stop(); X.finish(); restore(); });

const TEXT = "This part is finished. Shall I go on with the next part?";
// othersYield: the supervisor and C4 or Jev leave the turn to the confirm guard.
function othersYield(r, name, what) {
  J.quiet(r.supervisor, `${what} supervisor`);
  J.quiet(r.c4, `${what} ${name}`);
}

caseBegin("T22-one-instruction-after-the-dialog-was-reached", "hooks/lib/stop-block-priority.js");
for (const [name, env] of Object.entries(OTHERS)) {
  each("T22", X.ALL, `the dialog was reached in an earlier turn, the supervisor and ${name} want to block -> the confirm guard alone goes on`, async (m) => {
    const s = sceneFor(m, name);
    await J.reachDialog(s, "T22 setup");
    trustedTurn(s);
    X.armAlert(s);
    const r = await X.stopAll(s, TEXT, env(s));
    B.goesOn(s, r.confirm, "T22 confirm");
    othersYield(r, name, "T22");
  });
}
caseEnd();

caseBegin("I1-one-instruction-while-the-approval-is-prepared", "hooks/lib/stop-block-priority.js");
for (const [name, env] of Object.entries(OTHERS)) {
  each("I1", ["detail", "pr"], `the audit has not run, the supervisor and ${name} want to block -> the confirm guard alone goes on`, async (m) => {
    const s = sceneFor(m, name, { noAudit: true });
    X.armAlert(s);
    const r = await X.stopAll(s, TEXT, env(s));
    B.goesOn(s, r.confirm, "I1 confirm");
    othersYield(r, name, "I1");
  });
  each("I2", ["detail", "pr"], `work of an earlier turn is still open, the supervisor and ${name} want to block -> no instruction at all`, async (m) => {
    const s = sceneFor(m, name, { noAudit: true });
    B.launch(s, "agent");
    trustedTurn(s);
    X.armAlert(s);
    const r = await X.stopAll(s, TEXT, env(s));
    J.quiet(r.confirm, "I2 confirm");
    othersYield(r, name, "I2");
  });
}
caseEnd();
