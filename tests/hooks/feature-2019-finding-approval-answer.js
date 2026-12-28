"use strict";
// tests/hooks/feature-2019-finding-approval-answer.js
// Tests: hooks/pre-tool-use-askuser-jev.js, hooks/record-finding-approval-answer.js
// Tags: TL2, hooks, askuserquestion, pretooluse, posttooluse, finding-approval, approval-key, pending, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// #2019 S1-3/4, #3329: the PreToolUse hook leaves a pending row only for an approval dialog a script
// issued; the PostToolUse hook turns the chosen options into askuser-answer records whose keys come
// from the issued record, never from the label text.
// The full answer matrix is in feature-3329-filing-answer.js.
// TL3 gap: the real PostToolUse(AskUserQuestion) payload — tests/hooks/TL3-hook-finding-approval-answer.sh.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const W = require("./feature-3329-filing/world");
after(() => { W.cleanup(); restore(); });

const A = W.item("Finding A", "File A", ["11112222"]);
const B = W.item("Finding B", "File B", ["33334444"]);
const LIST = () => W.finalList([A, B]);
const pendingOf = (sid, id) => W.rows(sid, "pending").find((p) => p.tool_use_id === id);
const recordedKeys = (sid) => W.recordsOf(sid).filter((r) => r.type === "askuser-answer").flatMap((r) => r.keys.flat()).sort();

caseBegin("pending-only-for-approval-dialogs", "hooks/pre-tool-use-askuser-jev.js");
test("pending-only-for-approval-dialogs", () => {
  const retitled = (source) => ({ ...LIST(), dialog_id: source });
  // [dialog, issued by a script, pending written]
  const ROWS = [
    [W.confirmGate("Finding A"), true, true],
    [LIST(), true, true],
    [W.blockingFile("Finding A"), true, true],
    [LIST(), false, false],
    [retitled("write-code.edit-plan-approve"), false, false],
    [retitled("no-such.dialog"), false, false],
  ];
  for (const [entry, issued, want] of ROWS) {
    const name = `${entry.dialog_id}, issued=${issued}`;
    const sid = W.newSid();
    const id = W.newToolUseId();
    if (issued) W.issue(sid, entry);
    assert.strictEqual(W.pre(sid, id, entry).status, 0, `${name}: exit 0`);
    const p = pendingOf(sid, id);
    assert.strictEqual(Boolean(p), want, `${name}: pending written=${want}`);
    if (!want) continue;
    assert.strictEqual(p.dialog_id, entry.dialog_id, `${name}: dialog_id`);
    assert.strictEqual(p.prompt_id, W.promptId(sid), `${name}: input id`);
    assert.strictEqual(typeof p.route, "string", `${name}: route`);
    assert.strictEqual(p.input_had_answers, false, `${name}: input_had_answers false`);
    assert.deepStrictEqual(p.issued.approvals, entry.approvals, `${name}: approval keys copied from the issued record`);
  }
  const sid = W.newSid();
  const id = W.show(sid, LIST(), { answers: { [W.questionOf(LIST())]: A.label } });
  assert.strictEqual(pendingOf(sid, id).input_had_answers, true, "an input that carries answers");
});
caseEnd();

caseBegin("human-answer-yields-keys", "hooks/record-finding-approval-answer.js");
test("human-answer-yields-keys: string, multiSelect array, comma-joined", () => {
  const ROWS = [
    ["single label", A.label, ["11112222"]],
    ["multiSelect array", [A.label, B.label], ["11112222", "33334444"]],
    ["comma-joined, 2 picked", `${A.label}, ${B.label}`, ["11112222", "33334444"]],
  ];
  for (const [name, value, want] of ROWS) {
    const sid = W.newSid();
    W.ask(sid, LIST(), value);
    assert.deepStrictEqual(recordedKeys(sid), want, `${name}: keys`);
    for (const r of W.recordsOf(sid)) assert.strictEqual(r.dialog_id, W.FINAL, `${name}: dialog_id`);
  }
});
caseEnd();

caseBegin("label-with-two-keys-or-free-text-records-nothing", "hooks/record-finding-approval-answer.js");
test("a key written in the answer text gives no option approval", () => {
  for (const value of ["please file the first one", "File A [k:11112222]", "x [k:11112222] [k:33334444]", ["[kb:11112222+33334444]"]]) {
    const sid = W.newSid();
    W.ask(sid, LIST(), value);
    assert.deepStrictEqual(recordedKeys(sid), [], String(value));
  }
});
caseEnd();

caseBegin("non-human-or-unmatched-writes-nothing", "hooks/record-finding-approval-answer.js");
test("non-human-or-unmatched-writes-nothing", () => {
  const entry = LIST();
  // [name, tool_use_id of the pending row, fields over it]
  const ROWS = [
    ["route answered (Jev)", "toolu_n", { route: "answered" }],
    ["input_had_answers", "toolu_n", { input_had_answers: true }],
    ["no pending row of this call", "toolu_other", {}],
  ];
  for (const [name, id, over] of ROWS) {
    const sid = W.newSid();
    W.prompt(sid, "hello");
    W.appendRow(sid, W.APPROVAL, W.pendingRow(sid, id, entry, over));
    const before = W.raw(sid);
    const r = W.post(sid, "toolu_n", entry, { [W.questionOf(entry)]: A.label });
    assert.strictEqual(r.status, 0, `${name}: exit 0`);
    assert.strictEqual(W.raw(sid), before, `${name}: nothing written`);
  }
  const sid = W.newSid();
  assert.strictEqual(W.post(sid, "toolu_n", entry, { [W.questionOf(entry)]: A.label }).status, 0);
  assert.strictEqual(W.raw(sid), "", "no approval file at all: nothing recorded");
});
caseEnd();

caseBegin("pre-then-post-end-to-end", "hooks/record-finding-approval-answer.js");
test("pre-then-post-end-to-end: an approval dialog answered by the human", () => {
  const sid = W.newSid();
  W.ask(sid, W.confirmGate("Finding A"), "File it");
  assert.deepStrictEqual(recordedKeys(sid), [W.titleKey("Finding A")], "the key of the shown title is recorded");
});
caseEnd();

caseBegin("hooks-registered-in-real-settings", "settings.json");
test("hooks-registered-in-real-settings: the pending hook and the answer hook are wired to AskUserQuestion", () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(W.ROOT, "settings.json"), "utf8")).hooks || {};
  const registered = (event, script) => (hooks[event] || []).some((g) => g.matcher === "AskUserQuestion"
    && (g.hooks || []).some((h) => typeof h.command === "string" && h.command.includes(`hooks/${script}`)));
  assert.ok(registered("PreToolUse", "pre-tool-use-askuser-jev.js"), "PreToolUse(AskUserQuestion) runs pre-tool-use-askuser-jev.js");
  assert.ok(registered("PostToolUse", "record-finding-approval-answer.js"), "PostToolUse(AskUserQuestion) runs record-finding-approval-answer.js");
});
caseEnd();
