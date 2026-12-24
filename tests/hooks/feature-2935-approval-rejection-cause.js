"use strict";
// Tests: hooks/lib/presentation-turn/echo-rejection.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: who ended the echo decides: the user's own refusal asks for the approval again in the same turn, and
// anything else (a hook, permissions, an unknown or unreadable result) is a notice, so nothing loops.
// TL3 gap (what this test does NOT catch):
// - Claude Code writing the result of a real refused dialog to the transcript
// - a new Claude Code version changing the refusal text (the dialog then no longer comes back by itself)
// Closest-to-action mitigation: the tool results copy the shape of real transcripts; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const B = require("../lib/approval-scene-background");
const { each } = J;
after(() => { X.finish(); restore(); });

// Each row answers one more echo of the same turn. The rows share one scene, because a scene costs more than
// a Stop; the refusal of the user that follows them continues, so the rows were judged on a live scene.
const hookError = (why) => [`PreToolUse:Bash hook error: ${why}`, true, { toolUseResult: `Error: PreToolUse:Bash hook error: ${why}`, toolDenialKind: "permission-rule" }];
const NOT_THE_USER = [
  ["a hook refused it", hookError("[fixture-guard] this command is refused")],
  ["permissions.deny refused it", ["Permission to use Bash with command echo has been denied.", true]],
  ["no dialog can be opened here", ["This command requires approval", true, { toolUseResult: "Error: This command requires approval", toolDenialKind: "user-rejected" }]],
  ["an unknown error text", ["The approval was declined.", true]],
  ["the refusal text in the middle of another text", [`fixture: ${B.REJECTED}`, true]],
  ["the refusal text without is_error", [B.REJECTED, false]],
  ["Denied by user without is_error", ["Denied by user", undefined]],
  ["a result that is not text", [[{ type: "image", source: {} }], true]],
  ["an empty result", ["", true]],
];
caseBegin("B4-only-the-users-refusal-continues", "hooks/lib/presentation-turn/echo-rejection.js");
each("B4", ["outline", "pr"], "the echo ended without the user's refusal -> a notice at the first Stop; then a real refusal -> a continue", async (m) => {
  const s = X.scene(m);
  await J.reachDialog(s, "B4 setup");
  J.notice(await X.stop(s, X.line(s)), "B4 no result at all");
  for (const [name, args] of m === "outline" ? NOT_THE_USER : NOT_THE_USER.slice(0, 3)) {
    B.result(s, ...args);
    J.notice(await X.stop(s, X.line(s)), `B4 ${name}`);
    B.echoAgain(s);
  }
  B.reject(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B4 the user refused");
});
test("B4 outline: the user refused an earlier echo, a hook refused the last one -> a notice", async () => {
  const s = X.scene("outline");
  await J.reachDialog(s, "B4 setup");
  B.reject(s);
  B.echoAgain(s);
  B.result(s, ...hookError("[fixture-guard] this command is refused"));
  J.notice(await X.stop(s, X.line(s)), "B4 the last echo decides");
});
test("B4 outline: Denied by user, and the user's new message beside a repeated result -> a continue", async () => {
  const s = X.scene("outline");
  await J.reachDialog(s, "B4 setup");
  B.result(s, "Denied by user", true, { toolUseResult: "Error: Denied by user", toolDenialKind: "permission-rule" });
  B.answer(s, [B.item(s.toolUse, "Denied by user", true), { type: "text", text: "The user sent a new message while you were working:\nWhy is the second section needed?" }]);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B4 Denied by user");
});
caseEnd();

caseBegin("B5-the-second-of-two-parallel-echoes-does-not-hide-the-refusal", "hooks/lib/presentation-turn/echo-rejection.js");
for (const [form, wrap] of [["as it is", (t) => t], ["behind the hook error prefix", (t) => `PreToolUse:Bash hook error: ${t}`]]) {
  test(`B5 outline: the user refused the dialog, the other echo has our own dialog-reached refusal (${form}) -> a continue`, async () => {
    const s = X.scene("outline");
    await J.reachDialog(s, "B5 setup");
    const opened = s.toolUse;
    const second = await X.echo(s);
    J.denied(second, "B5 setup: the second echo");
    const own = wrap(J.reasonOf(second.checkpoint));
    B.answer(s, [B.item(opened, B.COMMENTED, true)]);
    B.result(s, own, true);
    J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "B5");
  });
}
caseEnd();
