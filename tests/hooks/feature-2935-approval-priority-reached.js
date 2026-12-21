"use strict";
// Tests: hooks/lib/stop-block-priority.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, stop-priority, supervisor-guard, c4, jev, parallel, approval, scope:issue-specific
// #2935: once the dialog was reached the session waits for the user's answer: the confirm guard, the
// supervisor, C4 and Jev are all silent until the approval settles.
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
const JV = require("./feature-2461-jev/fixture");
const mock = JV.startMock(path.join(X.PS.TMP, "jev-mock"));
const { OTHERS, sceneFor, trustedTurn } = X.rivals(JV, mock);
const { each } = J;
after(() => { mock.stop(); X.finish(); restore(); });

caseBegin("T22-nothing-blocks-once-the-dialog-was-reached", "hooks/lib/stop-block-priority.js");
for (const [name, env] of Object.entries(OTHERS)) {
  each("T22", X.ALL, `the dialog was reached, then the supervisor and ${name} want to block -> every hook waits for the user`, async (m) => {
    const s = sceneFor(m, name);
    await J.reachDialog(s, "T22 setup");
    trustedTurn(s);
    X.armAlert(s);
    const r = await X.stopAll(s, "Waiting for your answer. Shall I go on with the next part?", env(s));
    J.quiet(r.confirm, "T22 confirm");
    J.quiet(r.supervisor, "T22 supervisor");
    J.quiet(r.c4, `T22 ${name}`);
  });
}
caseEnd();
