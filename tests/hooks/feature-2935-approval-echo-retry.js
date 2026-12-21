"use strict";
// Tests: hooks/confirm-checkpoint/user-verified.js, hooks/lib/presentation-state.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, pr-link, approval, table-driven, scope:issue-specific
// #2935: an echo that did not end in an approval can be issued again. A refused or interrupted dialog is
// settled by presenting again; a refusal by the audit or the PM review is settled without a new presentation.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog being refused and being interrupted in the terminal and in VS Code
// - a real claude turn re-issuing the echo after a refusal; a real forge answering gh pr view
// Closest-to-action mitigation: both PreToolUse hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const P = require("./feature-3144-pm-review-writer/fixture");
const PM = P.make(X.PS.TMP);
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T12-refused-or-interrupted-dialog-can-be-presented-again", "hooks/lib/presentation-state.js");
for (const how of ["refused", "interrupted"]) {
  each("T12", X.ALL, `the dialog was ${how}, the line in the next turn -> the sentinel, and the dialog opens again`, async (m) => {
    const s = X.scene(m);
    await J.reachDialog(s, "T12 setup");
    X.refuse(s, how);
    X.newTurn(s, "show it to me again");
    await J.present(s, "T12");
    J.dialog(await X.echo(s), "T12");
  });
}
caseEnd();

caseBegin("T26-an-echo-refused-by-the-audit-or-the-pm-goes-through-once-settled", "hooks/confirm-checkpoint/user-verified.js");
test("T26 pr: refused by the TR5 audit, settled, the echo again in the same turn -> the dialog without presenting again", async () => {
  const s = X.prScene({ noAudit: true });
  await J.present(s, "T26 setup", X.cliLine(s));
  const e = await X.echo(s);
  assert.ok(J.denies(e.gate), `T26: the audit gate refuses; ${J.showEcho(e)}`);
  assert.ok(!J.noteOf(e.checkpoint), `T26: the checkpoint says nothing while the audit refuses; ${J.showEcho(e)}`);
  X.settlePrAudit(s);
  J.dialog(await X.echo(s), "T26 after the audit");
});
test("T26 pr: refused by a new PM review round, settled, the echo again in the same turn -> the dialog without presenting again", async () => {
  const pm = PM.pm("pm-a");
  PM.setOwners({ 3911: pm });
  const s = X.prScene({ issues: "- example-owner/example-repo#3911 fixture", preloads: [P.PRELOAD],
    env: { PM3144_PR_STUB: JSON.stringify({ state: "OPEN", number: String(X.F.PR_NUMBER) }) } });
  const req = (n) => PM.reqRow(n, pm.session_id, X.F.PR_NUMBER, X.headOf(s));
  const ok = (n) => PM.pmRow(n, "OK", pm.session_id, X.F.PR_NUMBER, X.headOf(s));
  PM.addRows(s.sid, [req(1), ok(1)]);
  await J.present(s, "T26 setup", X.cliLine(s));
  PM.addRows(s.sid, [req(2)]);
  const e = await X.echo(s);
  assert.ok(J.denies(e.gate), `T26: the PM gate refuses; ${J.showEcho(e)}`);
  assert.ok(!J.noteOf(e.checkpoint), `T26: the checkpoint says nothing while the PM review refuses; ${J.showEcho(e)}`);
  PM.addRows(s.sid, [ok(2)]);
  J.dialog(await X.echo(s), "T26 after the PM review");
});
caseEnd();
