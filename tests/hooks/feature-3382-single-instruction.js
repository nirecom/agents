#!/usr/bin/env node
"use strict";
// Tests: hooks/stop-ranked-blockers.js, hooks/stop-premature-stop-guard.js, hooks/lib/stop-block-priority.js
// Tags: TL2, hooks, stop-hook, block-priority, verbatim-display, order-independence, scope:issue-specific, pwsh-not-required
// #3382: while a body or a resume is owed, only the display guard speaks, whichever Stop hook answers first.
// TL3 gap (what this test does NOT catch):
// - the two hooks running truly in parallel inside a live Claude Code Stop
// Closest-to-action mitigation: both real hooks run on the same session in either order.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const ORDERS = [[V.RANKED, V.PREMATURE], [V.PREMATURE, V.RANKED]];
function assertOnlyRanked(tag, body, spoken, markRe) {
  for (const order of ORDERS) {
    const sid = V.newSession(tag);
    V.placeEntry(sid, V.REPORT, body);
    V.call(sid, "ls");
    V.say(sid, spoken);
    const label = `${tag}, ${order[0]} first`;
    const results = order.map((hook) => [hook, V.stop(sid, hook)]);
    const blocking = results.filter(([, r]) => r.block);
    assert.deepStrictEqual(blocking.map(([hook]) => hook), [V.RANKED], `${label}: ${JSON.stringify(results.map(([h, r]) => [h, r.out]))}`);
    assert.match(blocking[0][1].reason, markRe, label);
  }
}

caseBegin("single-instruction-after-registration", "hooks/stop-premature-stop-guard.js");
test("right after a registration only the ranked entry blocks, in both orders", () => {
  assertOnlyRanked("registered", "## Final Report\n- one", "The step is done.", /## Final Report\n- one/);
});
caseEnd();

caseBegin("single-instruction-after-display", "hooks/stop-ranked-blockers.js");
test("right after the body became shown only the ranked entry blocks, in both orders", () => {
  assertOnlyRanked("shown", "## Final Report\n- two", "## Final Report\n- two", /\[stop-block:display-resume:/);
});
caseEnd();

caseBegin("single-instruction-control", "hooks/stop-premature-stop-guard.js");
test("control: with nothing registered the premature-stop guard is the one that blocks", () => {
  const sid = V.newSession("control");
  V.call(sid, "ls");
  V.say(sid, "The step is done.");
  assert.strictEqual(V.stop(sid, V.PREMATURE).block, true, "the premature-stop guard blocks");
  assert.strictEqual(V.stop(sid, V.RANKED).block, false, "the ranked entry does not");
});
caseEnd();
