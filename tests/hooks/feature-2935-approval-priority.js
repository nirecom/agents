"use strict";
// Tests: hooks/lib/stop-block-priority.js
// Tags: TL2, hooks, stop-hook, confirm-gate, stop-priority, supervisor-guard, c4, jev, parallel, approval, scope:issue-specific
// #2935: while a version waits for its presentation only the confirm guard blocks the Stop; where it says
// nothing or cannot judge, the supervisor and C4 or Jev block as before. After the dialog: feature-2935-approval-priority-reached.js.
// TL3 gap (what this test does NOT catch):
// - Claude Code running the Stop hooks of one turn itself, choosing among their blocks, and the turn going on
// Closest-to-action mitigation: the hooks of one Stop run in parallel as processes on one input.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const JV = require("./feature-2461-jev/fixture");
const mock = JV.startMock(path.join(X.PS.TMP, "jev-mock"));
const { OTHERS, nextStep, sceneFor } = X.rivals(JV, mock);
const { each } = J;
after(() => { mock.stop(); X.finish(); restore(); });

caseBegin("T22-only-the-confirm-guard-blocks-while-a-presentation-waits", "hooks/lib/stop-block-priority.js");
for (const [name, env] of Object.entries(OTHERS)) {
  each("T22", X.ALL, `the presentation, the supervisor and ${name} block the same Stop -> the presentation's block alone`, async (m) => {
    const s = sceneFor(m, name);
    X.armAlert(s);
    const r = await X.stopAll(s, X.line(s), env(s));
    J.continuesWithSentinel(s, r.confirm, "T22 confirm");
    J.quiet(r.supervisor, "T22 supervisor");
    J.quiet(r.c4, `T22 ${name}`);
  });
  test(`T22 control: nothing to approve yet -> the supervisor and ${name} both block`, async () => {
    const s = sceneFor("outline", name, { noFile: true });
    X.armAlert(s);
    const r = await X.stopAll(s, "The outline is being written. Shall I go on?", env(s));
    J.quiet(r.confirm, "T22 control confirm");
    assert.ok(J.blocked(r.supervisor), `T22 control: the supervisor blocks; ${J.show(r.supervisor)}`);
    assert.ok(J.blocked(r.c4), `T22 control: ${name} blocks; ${J.show(r.c4)}`);
  });
}
caseEnd();

// The yield follows the same judgment as the confirm guard: nothing to present, or a judgment that cannot be
// made, does not yield.
caseBegin("T22-the-others-yield-only-while-the-confirm-guard-speaks", "hooks/lib/stop-block-priority.js");
for (const [name, env] of Object.entries(OTHERS)) {
  test(`T22 pr: the PR line was not shown yet, the supervisor and ${name} block the same Stop -> the confirm guard's block alone`, async () => {
    const s = sceneFor("pr", name);
    X.armAlert(s);
    const r = await X.stopAll(s, "The PR is open. Shall I go on?", env(s));
    B.goesOn(s, r.confirm, "T22 not shown confirm");
    J.quiet(r.supervisor, "T22 not shown supervisor");
    J.quiet(r.c4, `T22 not shown ${name}`);
  });
}
test("T22 outline: judging the plan's audit throws -> a notice, and the supervisor and C4 still block", async () => {
  const pre = `${X.PS.TMP}/readiness-throws.js`;
  fs.writeFileSync(pre, "const M = require('module'); const load = M._load;\n" +
    "M._load = function (req) { const r = load.apply(this, arguments); if (!/presentation-readiness(\\.js)?$/.test(String(req)) || !r) return r;\n" +
    "  return Object.assign({}, r, { stageReadiness() { throw new Error('fixture: the audit cannot be judged'); } }); };\n");
  const s = sceneFor("outline", "C4");
  X.armAlert(s);
  const env = nextStep(s, "invoke");
  env.NODE_OPTIONS += ` --require "${pre}"`;
  const r = await X.stopAll(s, X.line(s), env);
  J.notice(r.confirm, "T22 unknown confirm");
  assert.ok(J.blocked(r.supervisor), `T22 unknown: the supervisor blocks; ${J.show(r.supervisor)}`);
  assert.ok(J.blocked(r.c4), `T22 unknown: C4 blocks; ${J.show(r.c4)}`);
});
caseEnd();
