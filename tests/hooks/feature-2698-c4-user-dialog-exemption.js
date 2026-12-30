"use strict";
// Tests: hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, hooks/lib/stop-exemption-policy.js, hooks/stop-premature-stop-guard/close-lane.js, hooks/stop-premature-stop-guard/exemptions.js, hooks/lib/audit-launch-lines.js
// Tags: TL2, hooks, stop-hook, c4, c2, supervisor-guard, exemption, user-dialog-turn, premature-stop, mechanism-failure, scope:issue-specific, ask-user-question, system-message-contract, workflow-abort, regression-2920, pm-session, session-close, stop-hook-active
// #2698 change 1: the real C4 Stop hook stays silent (no block, no finding) when the turn ends
// a dialog with the user, while the same session blocks for a non-dialog turn and for no
// transcript; the mechanism-failure lane still blocks on a stall. The real C2 supervisor-guard
// with the alert armed is silent for a dialog turn and blocks otherwise.
// The C4 dialog cases are here; the other cases live in ./feature-2698-c4-user-dialog-exemption/, with their markers.
// TL3 gap (what this test does NOT catch):
// - a live Claude Code session writing the transcript and honouring the decision:block payload
// Closest-to-action mitigation: both hooks run as real child processes on a Stop stdin payload.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { after, test } = require("node:test");
const S = require("./feature-2698-c4-user-dialog-exemption/_shared");

const restore = isolate();
process.env.CONV_LANG = "english";
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => { restore(); S.X.rmRoot(S.ROOT); });

const { X, C4, started, findingsOf, AUQ_END } = S;
// A user question followed by a write tool in the same turn is work, not dialog — even when the
// final text also ends with a question, so the tool alone is what decides.
const WRITE_AFTER_QUESTION = (tool) => [X.U("Why does it fail?"), X.A(X.TU(tool, { file_path: "a.js", command: "ls" })), X.R(),
  X.A(X.T("I fixed a.js. Which file should I look at next?"))];
// Questions asked in plain text: an English one and a Japanese one (\u-escaped and decoded by
// JSON.parse, so no CJK sits in this source).
const QUESTIONS = {
  english: "Which file should I look at next?",
  japanese: JSON.parse('"\\u6b21\\u306f\\u3069\\u306e\\u30d5\\u30a1\\u30a4\\u30eb\\u3092\\u898b\\u307e\\u3059\\u304b\\uff1f"'),
};
const TEXT_QUESTION_TURNS = {
  "a Write in the turn": (q) => [X.U("Look into it.", { origin: { kind: "human" } }),
    X.A(X.TU("Write", { file_path: "a.js" })), X.R(), X.A(X.T(q))],
  "a task-notification opener": (q) => [X.U("<task-notification>run done</task-notification>", { origin: { kind: "task-notification" } }),
    X.A(X.TU("Read")), X.R(), X.A(X.T(q))],
};
const AUQ_GUIDANCE = "If this turn is waiting on a user decision, ask it with the AskUserQuestion tool instead of plain text.";
// assertC4Blocked — rc 2 + [C4 premature-stop] + the warning/workflow finding + the alert armed.
function assertC4Blocked(dir, sid, r) {
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && r.json.decision === "block" && /\[C4 premature-stop\]/.test(r.json.reason), `C4 block (got ${r.stdout})`);
  const st = X.readSup(dir, sid);
  const list = (st && st.layer1 && st.layer1.findings) || [];
  const f = list.find((x) => x.reporter === "stop-premature-stop-guard");
  assert.ok(f, `a stop-premature-stop-guard finding is recorded (got ${JSON.stringify(list)})`);
  assert.strictEqual(f.severity, "warning");
  assert.ok(Array.isArray(f.categories) && f.categories.includes("workflow"), "category workflow");
  assert.match(f.detail, /^premature-stop: ACTION=invoke ignored/);
  assert.strictEqual(typeof (st.alert && st.alert.alert_armed_at), "string", "the alert is scheduled (alert_armed_at set)");
}

caseBegin("c4-dialog-turn-is-silent", "hooks/stop-premature-stop-guard.js");
test("control: a non-dialog transcript blocks with [C4 premature-stop], records the finding, arms the alert", () => {
  const { dir, sid } = started("ctl");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
  assertC4Blocked(dir, sid, r);
});
for (const tool of ["Edit", "Write", "Bash"]) {
  test(`a user question followed by ${tool} in the turn is not exempt: block + finding + alert armed`, () => {
    const { dir, sid } = started(`w${tool}`);
    const r = X.runHook(C4, dir, X.stopInput(dir, sid, WRITE_AFTER_QUESTION(tool)));
    assertC4Blocked(dir, sid, r);
  });
}
test("no transcript at all still blocks (undecidable is not dialog)", () => {
  const { dir, sid } = started("none");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, null));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout})`);
});
test("dialog transcript: exit 0, no output, no finding recorded", () => {
  const { dir, sid } = started("dlg");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.DIALOG()));
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(r.stdout.trim(), "", "no decision payload");
  assert.deepStrictEqual(findingsOf(dir, sid), [], "no premature-stop finding");
});
test("the same session blocks again once a non-dialog turn ends", () => {
  const { dir, sid } = started("seq");
  assert.strictEqual(X.runHook(C4, dir, X.stopInput(dir, sid, X.DIALOG(), "a")).status, 0);
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG(), "b"));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout})`);
});
caseEnd();

caseBegin("c4-text-question-is-not-exempt", "hooks/stop-premature-stop-guard.js");
for (const [shape, build] of Object.entries(TEXT_QUESTION_TURNS)) {
  for (const [lang, q] of Object.entries(QUESTIONS)) {
    test(`a plain-text ${lang} question with ${shape}: block + finding + alert armed`, () => {
      const { dir, sid } = started(`tq${lang}${shape.length}`);
      const r = X.runHook(C4, dir, X.stopInput(dir, sid, build(q)));
      assertC4Blocked(dir, sid, r);
    });
  }
}
caseEnd();

caseBegin("c4-askuserquestion-end-is-silent", "hooks/stop-premature-stop-guard.js");
test("a turn ending in AskUserQuestion: exit 0, no output, no finding", () => {
  const { dir, sid } = started("auq");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, AUQ_END()));
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(r.stdout.trim(), "", "no decision payload");
  assert.deepStrictEqual(findingsOf(dir, sid), [], "no premature-stop finding");
});
caseEnd();

caseBegin("c4-block-reason-askuserquestion-guidance", "hooks/stop-premature-stop-guard.js");
test("the C4 premature-stop block reason tells the model to ask decisions with AskUserQuestion", () => {
  const { dir, sid } = started("guide");
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG()));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && typeof r.json.reason === "string" && r.json.reason.includes(AUQ_GUIDANCE),
    `the reason carries the AskUserQuestion guidance (got ${r.stdout})`);
});
caseEnd();

caseBegin("c4-mechanism-lane-unchanged", "hooks/stop-premature-stop-guard.js");
test("a stalled step plus a dialog transcript still emits the mechanism-failure block", () => {
  const { dir, sid } = started("mech");
  X.markSteps(dir, sid, [["research", "in_progress"]]);
  X.backdateStep(dir, sid, "research", 30 * 60 * 60 * 1000);
  const r = X.runHook(C4, dir, X.stopInput(dir, sid, X.DIALOG()));
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && /\[C4 mechanism-failure\]/.test(r.json.reason), `mechanism block (got ${r.stdout})`);
});
caseEnd();

caseBegin("matrix-row-user-dialog-turn", "hooks/lib/stop-exemption-policy.js");
test("EXEMPTION_MATRIX row user-dialog-turn = {c4:true, c2:true, nextStep:false, promptNotify:false}", () => {
  const { EXEMPTION_MATRIX } = require(X.lib("hooks/lib/stop-exemption-policy.js"));
  assert.deepStrictEqual(EXEMPTION_MATRIX["user-dialog-turn"], { c4: true, c2: true, nextStep: false, promptNotify: false });
});
caseEnd();

require("./feature-2698-c4-user-dialog-exemption/supervisor-lane");
require("./feature-2698-c4-user-dialog-exemption/workflow-aborted");
require("./feature-2698-c4-user-dialog-exemption/pm-session");
require("./feature-2698-c4-user-dialog-exemption/stop-count");
require("./feature-2698-c4-user-dialog-exemption/close-lane");
