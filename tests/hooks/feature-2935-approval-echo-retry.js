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
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const R = require("../lib/reproduction-record-fixture");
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

// --- #3229: the release dialog of a bug fix shows what the reproduction gave, or does not open ---
// One scene per delivery serves several echoes, because a scene costs more than an echo.
const LINE = `reproduction: exit 0 (HEAD ${R.HEAD.slice(0, 7)}) — fixed`;
const signal = (s, value) => X.inScene(s, () => X.annotate(s, "branching_complete", "bugfix_signal", value));
const record = (s) => X.inScene(s, () => R.record(s.sid, { stdout: "fixed\n" }));
// otherSession(s): another session of the same directories has a result; it is never this release's result.
const otherSession = (s) => X.inScene(s, () => {
  const sid = R.newSession(`other-${s.sid}`, { cwd: s.cwd });
  R.record(sid, { stdout: "another session\n" });
  R.waive(sid, "another session");
});
const offMarker =(s) => path.join(X.wf().getSessionStateDir(s.sid), `${s.sid}.workflow-off`);
const contextOf = (e) => String(((e.checkpoint.json || {}).hookSpecificOutput || {}).additionalContext || "");
function showsResult(e, what) {
  J.dialog(e, what);
  assert.ok(J.noteOf(e.checkpoint).split("\n").includes(`[user-verified] ${LINE}`), `${what}: the dialog text; ${J.showEcho(e)}`);
  assert.ok(contextOf(e).includes(LINE), `${what}: the model is told the same line; ${J.showEcho(e)}`);
}
function showsNoResult(e, what) {
  J.dialog(e, what);
  assert.ok(!/reproduction/i.test(J.noteOf(e.checkpoint) + contextOf(e)), `${what}: ${J.showEcho(e)}`);
}
function refusesUnreadable(e, what) {
  assert.ok(J.denies(e.checkpoint) && !J.denies(e.gate), `${what}: the checkpoint alone refuses; ${J.showEcho(e)}`);
  const why = J.reasonOf(e.checkpoint);
  assert.match(why, /reproduction-unreadable/, what);
  const [run, waiver] = [why.indexOf("reproduction-evidence run"), why.indexOf("WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED")];
  assert.ok(run >= 0 && run < waiver, `${what}: a run first, then the waiver: ${why}`);
  assert.ok(!/enforce-workflow-off/.test(why), `${what}: both ways out work, so the last resort is not named: ${why}`);
}

caseBegin("a-pr-release-shows-the-reproduction-result", "hooks/confirm-checkpoint/user-verified.js");
test("#3229 pr: no result refuses, a recorded run opens the dialog with its line without presenting again", async () => {
  const s = X.prScene();
  signal(s, "bugfix");
  otherSession(s);
  await J.present(s, "pr setup", X.cliLine(s));
  refusesUnreadable(await X.echo(s), "pr without a result");
  record(s);
  showsResult(await X.echo(s), "pr with a recorded run");
});
test("#3229 pr, suspended: an unreadable result does not refuse, a readable one is still shown", async () => {
  const s = X.prScene();
  signal(s, "bugfix");
  await J.present(s, "pr suspended setup", X.cliLine(s));
  fs.writeFileSync(offMarker(s), "");
  showsNoResult(await X.echo(s), "pr suspended without a result");
  record(s);
  showsResult(await X.echo(s), "pr suspended with a recorded run");
});
caseEnd();

caseBegin("a-direct-push-release-shows-the-reproduction-result", "hooks/confirm-checkpoint/user-verified.js");
test("#3229 direct push: nothing for another kind of change; a bug fix is refused, or shown, by its result", async () => {
  const s = X.prScene({ profile: { deliveryPath: "direct" } });
  showsNoResult(await X.echo(s), "direct, not a bug fix");
  signal(s, "bugfix");
  otherSession(s);
  refusesUnreadable(await X.echo(s), "direct without a result");
  fs.writeFileSync(offMarker(s), "");
  showsNoResult(await X.echo(s), "direct suspended without a result");
  record(s);
  showsResult(await X.echo(s), "direct suspended with a recorded run");
  fs.rmSync(offMarker(s));
  showsResult(await X.echo(s), "direct with a recorded run");
});
caseEnd();
