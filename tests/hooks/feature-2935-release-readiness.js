"use strict";
// Tests: hooks/workflow-gate/release-readiness.js, hooks/confirm-checkpoint/user-verified.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, pr-link, pm-review, approval, table-driven, scope:issue-specific
// #2935: the command that shows the PR line and the hook that opens the release dialog judge one scene alike: the
// PM review, then the TR5 audit. Judging changes nothing: only bin/pr-link and workflow-gate.js start an audit.
// TL3 gap (what this test does NOT catch):
// - a real PM session answering a review, a real audit subagent, a real forge
// Closest-to-action mitigation: bin/pr-link and both PreToolUse hooks run as processes on the real state files.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
after(() => { X.finish(); restore(); });

// hook(s, name): one PreToolUse hook alone on the approval echo, so its own effect can be told apart.
const hook = (s, name) => X.spawnHook(`hooks/${name}`, { session_id: s.sid, transcript_path: s.transcript, cwd: s.cwd,
  hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: X.command(s), description: "approval" } }, X.envOf(s), s.cwd);
// auditIsStale(s): an audited input changed, so the TR5 audit has to run again and no run is open.
const auditIsStale = (s) => fs.appendFileSync(path.join(s.plansDir, `${s.sid}-detail.md`), "\nrevised after the audit\n");
const PM_CAUSE = /user_verification PM review/;
const AUDIT_CAUSE = /TR5/;
// A scene of its own per row: the line is shown and the echo asked for first, then `then` unsettles the release.
const ROWS = {
  "the PM review is pending": { then: (s) => s.ask(2), cause: PM_CAUSE, not: AUDIT_CAUSE },
  "the audit has not run": { then: auditIsStale, cause: AUDIT_CAUSE, not: PM_CAUSE },
  "the audit holds (BLOCK)": { then: (s) => X.settlePrAudit(s, "BLOCK"), cause: AUDIT_CAUSE, not: PM_CAUSE },
  "both are pending": { then: (s) => { s.ask(2); auditIsStale(s); }, cause: PM_CAUSE, not: AUDIT_CAUSE },
};
async function sceneOf(then) {
  const s = B.pmScene();
  s.ask(1);
  s.ok(1);
  await J.present(s, "setup", X.line(s));
  if (then) then(s);
  return s;
}

caseBegin("G1-the-pr-line-and-the-echo-agree", "hooks/workflow-gate/release-readiness.js");
for (const [name, row] of Object.entries(ROWS)) {
  test(`G1 ${name} -> neither the PR line nor the dialog, both for the same cause`, async () => {
    const s = await sceneOf(row.then);
    const gate = await hook(s, "workflow-gate.js");
    assert.ok(J.denies(gate), `G1 setup: the gate refuses; ${J.show(gate)}`);
    const link = B.prLink(s);
    B.holdsLine(link, "G1 bin/pr-link");
    for (const [who, text] of [["workflow-gate.js", J.reasonOf(gate)], ["bin/pr-link", link.out]]) {
      assert.match(text, row.cause, `G1 ${who}: the cause`);
      assert.doesNotMatch(text, row.not, `G1 ${who}: only the first unsettled check is named`);
    }
  });
}
test("G1 both are settled -> the PR line and the dialog", async () => {
  const s = await sceneOf(null);
  B.givesLine(s, B.prLink(s), "G1 bin/pr-link");
  J.dialog(await X.echo(s), "G1 echo");
});
caseEnd();

caseBegin("G2-the-dialog-check-changes-nothing", "hooks/confirm-checkpoint/user-verified.js");
for (const [name, row] of Object.entries(ROWS)) {
  test(`G2 ${name} -> the checkpoint opens no dialog, starts no audit, and keeps the echo for later`, async () => {
    const s = await sceneOf(row.then);
    const read = () => ({ audit: B.auditOf(s), stage: X.inScene(s, () => X.hook("lib/presentation-state").readState(s.sid, "user_verification")) });
    const before = read();
    J.quiet(await hook(s, "confirm-checkpoint.js"), "G2 checkpoint");
    assert.deepStrictEqual(read(), before, "G2: the audit runs and the stage record stay as they were");
  });
}
caseEnd();
