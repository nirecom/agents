"use strict";
// tests/bin/feature-3314-exits/refusals.js
// #3314: the re-approval cannot be shortened: the echo is refused while only the audit of the older intent
// exists, and while the revised intent was never presented. Each case then takes the missing step and
// succeeds, so the refusal is shown to come from that step alone. Regression cases.
const assert = require("node:assert");
const X = require("./scene");
const RE = require("./reapprove");
const J = require("../../lib/approval-scene-judge");
const { runCells, returnsToOrigin } = require("./run-cells");

const A = X.A;
const ROWS = [X.row("add", X.FRESH, X.DEF.fresh)];

async function revised(situation) {
  const s = await X.open({ situation, origin: "review_docs" });
  RE.revise(s, ROWS);
  X.must(await X.drift(s, "clarify_intent"), 0, "drift record of the revised intent");
  s.approvals = A.approvalsOf(s);
  return s;
}
async function refused(s, what, reason) {
  const e = await A.echo(s);
  J.denied(e, what);
  assert.match(J.reasonOf(e.checkpoint), reason, `${what}: refused for another reason; ${J.showEcho(e)}`);
  assert.strictEqual(A.approvalsOf(s), s.approvals, `${what}: an approval was recorded`);
}

runCells([
  { exit: "refusal older audit", situation: "in-progress", fn: async (situation) => {
    const s = await revised(situation);
    await A.stop(s, A.cliLine(s));
    await refused(s, "only the audit of the older intent exists", /pre-confirm-audit/);
    A.newTurn(s, "go on");
    await RE.gate(s);
    await RE.approve(s, "after the audit of the present intent");
    await returnsToOrigin(s);
  } },
  { exit: "refusal not presented", situation: "in-progress", fn: async (situation) => {
    const s = await revised(situation);
    await RE.gate(s);
    await refused(s, "the revised intent was never presented", /present|shown|line/i);
    A.newTurn(s, "go on");
    await RE.approve(s, "after the presentation");
    await returnsToOrigin(s);
  } },
]);
