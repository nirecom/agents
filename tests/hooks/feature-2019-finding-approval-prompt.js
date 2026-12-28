"use strict";
// tests/hooks/feature-2019-finding-approval-prompt.js
// Tests: hooks/record-finding-approval-prompt.js
// Tags: TL2, hooks, user-prompt-submit, finding-approval, typed-command, slash-command, fail-open, table-driven, scope:issue-specific, pwsh-not-required
// #2019 S1-2, #3329: every user prompt gets a new input id and one `prompt` row — a typed-command
// record without the prompt body when the prompt invokes /issue-create (wrapped or bare first line),
// else an utterance; approvals of the previous prompt stop counting. Every error path exits 0.
// TL3 gap: the real UserPromptSubmit payload of a live session (the wrapped form is the CC transcript shape).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const W = require("./feature-3329-filing/world");
after(() => { W.cleanup(); restore(); });

const SECRET = "body-marker-7f3a-do-not-record";
const WRAPPED = `<command-message>issue-create is running…</command-message>\n<command-name>/issue-create</command-name>\n<command-args>${SECRET}</command-args>`;
const ITEM = W.item("Fixture finding");
const onlyRecord = (sid, name) => {
  const rows = W.rows(sid, "prompt").filter((r) => r.prompt_id === W.promptId(sid));
  assert.strictEqual(rows.length, 1, `${name}: exactly one prompt row of the new input`);
  return rows[0].record;
};

caseBegin("typed-command-written-for-wrapped-and-bare", "hooks/record-finding-approval-prompt.js");
test("typed-command-written-for-wrapped-and-bare", () => {
  const ROWS = [
    ["wrapped /issue-create", WRAPPED],
    ["bare /issue-create on line 1", `/issue-create ${SECRET}\nmore text`],
  ];
  for (const [name, prompt] of ROWS) {
    const sid = W.newSid();
    W.prompt(sid, prompt);
    const rec = onlyRecord(sid, name);
    assert.strictEqual(rec.type, "typed-command", `${name}: record type`);
    assert.strictEqual(rec.keys, null, `${name}: not limited to a finding`);
    assert.ok(!Number.isNaN(Date.parse(rec.at)), `${name}: at is a time`);
    assert.ok(!W.raw(sid).includes(SECRET), `${name}: the prompt body is not recorded`);
  }
});
caseEnd();

// replaces(sid, prompt, name) — an option approval exists; the prompt ends it and leaves an utterance.
function replaces(prompt, name) {
  const sid = W.newSid();
  W.ask(sid, W.finalList([ITEM]), [ITEM.label]);
  const [old] = W.usable(sid, W.claimOf(ITEM));
  assert.strictEqual(old && old.type, "askuser-answer", `${name}: premise`);
  W.prompt(sid, prompt);
  const rec = onlyRecord(sid, name);
  assert.deepStrictEqual([rec.type, rec.text], ["utterance", prompt], name);
  assert.deepStrictEqual(W.usable(sid, W.claimOf(ITEM)).map((r) => r.id), [rec.id], `${name}: the earlier approval is gone`);
}

caseBegin("bare-on-line-2-not-detected", "hooks/record-finding-approval-prompt.js");
test("bare-on-line-2-not-detected", () => {
  replaces("please look at this\n/issue-create now", "a /issue-create on line 2 is not an invocation");
});
caseEnd();

caseBegin("non-invoking-prompt-replaces-approval", "hooks/record-finding-approval-prompt.js");
test("non-invoking-prompt-replaces-approval", () => {
  for (const [name, prompt] of [["plain prose", "file the bug please"], ["another skill", "/issue-close-verified 12"], ["prefix collision", "/issue-create-batch x"]]) replaces(prompt, name);
});
caseEnd();

caseBegin("write-failure-exits-0", "hooks/record-finding-approval-prompt.js");
test("write-failure-exits-0: an unwritable state dir is fail-open", () => {
  const blocker = path.join(W.SCRATCH, "not-a-dir");
  fs.writeFileSync(blocker, "x");
  const pinned = process.env.WORKFLOW_STATE_DIR;
  process.env.WORKFLOW_STATE_DIR = path.join(blocker, "state");
  try { W.prompt(W.newSid(), WRAPPED); } finally { process.env.WORKFLOW_STATE_DIR = pinned; }
});
caseEnd();
