"use strict";
// tests/hooks/feature-3329-filing-answer.js
// Tests: hooks/record-finding-approval-answer.js, hooks/lib/finding-approval/answer.js, hooks/lib/finding-approval/store.js, hooks/lib/finding-approval/issued.js
// Tags: TL2, hooks, askuserquestion, posttooluse, pretooluse, finding-approval, append-only, concurrency, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// #3329: what an answer to an approval dialog records, which earlier approvals it voids, and that a
// hook held in the middle of its work can neither restore an old approval nor remove a new one.
// Every verdict is read through readUsable(), the read G0 makes; helpers are in feature-3329-filing/.
// TL3 gap: the real payload with a note on an option. TL3-hook-finding-approval-answer.sh covers option answers.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");

const restore = isolate();
const W = require("./feature-3329-filing/world");
after(() => { W.cleanup(); restore(); });

const ok = (r, label) => assert.strictEqual(r.status, 0, `${label}: exit 0 (${r.stderr.slice(0, 300)})`);
const ALPHA = W.item("Alpha finding");
const BETA = W.item("Beta finding", "File beta, gamma and delta");
const PAIR = W.item("Paired findings", "File the pair", ["aaaa1111", "bbbb2222"]);
const LIST = () => W.finalList([ALPHA, BETA, PAIR]);
const typesFor = (sid, items) => items.map((it) => W.usableTypes(sid, W.claimOf(it)).join("+"));
const ONE = "askuser-answer";
const UNREADABLE = "<some-new-tag>\nhello";
const onlyAnswerRow = (sid, id) => {
  const found = W.rows(sid, "answer").filter((r) => r.tool_use_id === id);
  assert.strictEqual(found.length, 1, "one answer row for the dialog");
  return found[0];
};

caseBegin("only-chosen-options-approve", "hooks/lib/finding-approval/answer.js");
test("only-chosen-options-approve: array and joined-string answers", () => {
  // [name, answer, usable types for ALPHA / BETA / PAIR]
  const TABLE = [
    ["array, one", [ALPHA.label], [ONE, "", ""]],
    ["array, two with a comma label", [ALPHA.label, BETA.label], [ONE, ONE, ""]],
    ["array, a paired item", [PAIR.label], ["", "", ONE]],
    ["string, one", ALPHA.label, [ONE, "", ""]],
    ["string, the comma label alone", BETA.label, ["", ONE, ""]],
    ["joined string, the comma label first", `${BETA.label}, ${PAIR.label}`, ["", ONE, ONE]],
    ["joined string, all", `${ALPHA.label}, ${BETA.label}, ${PAIR.label}`, [ONE, ONE, ONE]],
    ["the declining option", ["None of these"], ["", "", ""]],
  ];
  for (const [name, answer, want] of TABLE) {
    const sid = W.newSid();
    const id = W.ask(sid, LIST(), answer);
    assert.deepStrictEqual(typesFor(sid, [ALPHA, BETA, PAIR]), want, name);
    assert.strictEqual(onlyAnswerRow(sid, id).records.length, want.filter(Boolean).length, `${name}: one record per chosen option`);
  }
});
test("a label shown with other spacing still matches its option", () => {
  const sid = W.newSid();
  const entry = LIST();
  const shown = W.payloadOf(entry);
  shown.questions[0].options[0].label = ` ${ALPHA.label.replace(" ", "   ")} `;
  W.ask(sid, entry, [shown.questions[0].options[0].label], { over: { questions: shown.questions } });
  assert.deepStrictEqual(typesFor(sid, [ALPHA, BETA]), [ONE, ""]);
});
test("labels equal up to a trailing number select only the chosen one", () => {
  const stem = `File ${"long title ".repeat(6)}`.trim();
  const first = W.item("Long A", `${stem} (1)`);
  const second = W.item("Long B", `${stem} (2)`);
  const sid = W.newSid();
  W.ask(sid, W.finalList([first, second]), `${stem} (2)`);
  assert.deepStrictEqual(typesFor(sid, [first, second]), ["", ONE]);
});
test("an approval covers the shown title or the exact key set, never part of a set", () => {
  const sid = W.newSid();
  W.ask(sid, LIST(), [PAIR.label]);
  const at = (findingKeys) => W.usableTypes(sid, { findingKeys, titleKey: W.titleKey("another title") });
  assert.deepStrictEqual(at([...PAIR.keys].reverse()), [ONE], "the same set in another order");
  assert.deepStrictEqual(at([PAIR.keys[0]]), [], "one key of the set");
  assert.deepStrictEqual(at([...PAIR.keys, "cccc3333"]), [], "a larger set");
});
caseEnd();

caseBegin("text-in-an-answer-is-an-utterance", "hooks/lib/finding-approval/answer.js");
test("text-in-an-answer-is-an-utterance: no option approval, one utterance with choice, text and context apart", () => {
  const NOTE = "Please rename it before filing.";
  const title = "Gamma finding";
  const gate = () => W.confirmGate(title);
  const own = [[W.titleKey(title)]];
  // [name, entry, answer, note placement or null, record keys, chosen label or null]
  const TABLE = [
    ["note in tool_response", gate(), "File it", "response", own, "File it"],
    ["note in tool_input", gate(), "File it", "input", own, "File it"],
    ["free text only", gate(), NOTE, null, own, null],
    ["blocking-file with a note", W.blockingFile(title), "File an issue", "response", null, "File an issue"],
    ["array with a free-text element", LIST(), [ALPHA.label, NOTE], null, [ALPHA.keys, BETA.keys, PAIR.keys], ALPHA.label],
    ["joined string with trailing free text", LIST(), `${BETA.label}, ${NOTE}`, null, [ALPHA.keys, BETA.keys, PAIR.keys], BETA.label],
  ];
  for (const [name, entry, answer, notesIn, keys, label] of TABLE) {
    const sid = W.newSid();
    const id = W.ask(sid, entry, answer, notesIn ? { notes: { [W.questionOf(entry)]: NOTE }, notesIn } : {});
    const { records } = onlyAnswerRow(sid, id);
    assert.deepStrictEqual(records.map((r) => r.type), ["utterance"], `${name}: one utterance and no option approval`);
    const [rec] = records;
    assert.strictEqual(rec.via, "dialog-text", `${name}: via`);
    assert.strictEqual(rec.dialog_id, entry.dialog_id, `${name}: dialog_id`);
    assert.deepStrictEqual(rec.keys, keys, `${name}: keys`);
    assert.strictEqual(rec.slots, keys ? keys.length : 1, `${name}: slots`);
    assert.ok(rec.text.includes(NOTE), `${name}: the text is kept`);
    if (label) assert.ok(rec.text.includes(label), `${name}: the choice is kept beside the text`);
    assert.ok(rec.context.includes(W.questionOf(entry)), `${name}: the question is the context`);
    assert.ok(!rec.context.includes(NOTE), `${name}: the text is not repeated as context`);
    for (const s of entry.shown) assert.ok(rec.context.includes(s.title), `${name}: shown item ${s.title}`);
  }
});
caseEnd();

caseBegin("single-select-takes-one-label", "hooks/lib/finding-approval/answer.js");
test("single-select-takes-one-label: a second label after the comma is the user's text; multiSelect keeps both", () => {
  const [YES, NO] = ["File it", "Do not file it"];
  for (const [first, second] of [[YES, NO], [NO, YES]]) {
    const sid = W.newSid();
    const id = W.ask(sid, W.confirmGate("Sigma finding"), `${first}, ${second}`);
    const { records } = onlyAnswerRow(sid, id);
    assert.deepStrictEqual(records.map((r) => r.type), ["utterance"], `${first}, ${second}: no option approval`);
    assert.deepStrictEqual(records[0].text.split("\n"), [`Selected option: ${first}`, `Written text: ${second}`]);
  }
  const single = LIST();
  single.questions[0].multiSelect = false;
  for (const [entry, want] of [[single, ["utterance"]], [LIST(), [ONE, ONE]]]) {
    const sid = W.newSid();
    const id = W.ask(sid, entry, `${ALPHA.label}, ${PAIR.label}`);
    assert.deepStrictEqual(onlyAnswerRow(sid, id).records.map((r) => r.type), want, `multiSelect ${entry.questions[0].multiSelect}`);
  }
});
caseEnd();

caseBegin("a-note-stays-with-its-question", "hooks/lib/finding-approval/answer.js");
test("a-note-stays-with-its-question: with several questions each block opens with its question", () => {
  const NOTE = "leave this one for later";
  const entry = W.finalList([ALPHA, BETA, PAIR], 1);
  const [q0, q1, q2] = [0, 1, 2].map((i) => W.questionOf(entry, i));
  const answers = { [q0]: ALPHA.label, [q1]: BETA.label, [q2]: PAIR.label };
  const picks = [[q0, ALPHA], [q1, BETA], [q2, PAIR]].map(([q, it]) => [`Question: ${q}`, `Selected option: ${it.label}`]);
  const textOf = (given, opts) => {
    const sid = W.newSid();
    const id = W.show(sid, entry);
    ok(W.post(sid, id, entry, given, opts), "answer");
    const { records } = onlyAnswerRow(sid, id);
    assert.deepStrictEqual(records.map((r) => r.type), ["utterance"]);
    return records[0].text.split("\n");
  };
  for (const [at, q] of [q0, q1, q2].entries()) {
    const want = picks.flatMap((p, i) => (i === at ? [...p, `Written text: ${NOTE}`] : p));
    for (const notesIn of ["response", "input"]) assert.deepStrictEqual(textOf(answers, { notes: { [q]: NOTE }, notesIn }), want, `question ${at}, ${notesIn}`);
  }
  assert.deepStrictEqual(textOf({ [q1]: NOTE }), [`Question: ${q1}`, `Written text: ${NOTE}`], "a question with nothing said is not listed");
});
caseEnd();

caseBegin("empty-answers-leave-the-dialog-open", "hooks/record-finding-approval-answer.js");
test("empty-answers-leave-the-dialog-open: nothing is appended and the answer that comes later counts", () => {
  const entry = W.finalList([ALPHA]);
  const question = W.questionOf(entry);
  const LATER = [
    ["a late answer", (sid) => W.prompt(sid, W.lateAnswer([[question, ALPHA.label]]))],
    ["a second result", (sid, id) => ok(W.post(sid, id, entry, { [question]: ALPHA.label }), "second result")],
  ];
  for (const [name, answerLater] of LATER) {
    for (const [how, opts] of [["no notes", {}], ["blank note", { notes: { [question]: "  " } }]]) {
      const sid = W.newSid();
      const id = W.show(sid, entry);
      const before = W.raw(sid);
      ok(W.post(sid, id, entry, {}, opts), `${name}, ${how}`);
      assert.strictEqual(W.raw(sid), before, `${name}, ${how}: nothing appended`);
      answerLater(sid, id);
      assert.deepStrictEqual(typesFor(sid, [ALPHA]), [ONE], `${name}, ${how}`);
    }
  }
});
test("a note without a chosen option is still recorded", () => {
  const entry = W.finalList([ALPHA]);
  for (const notesIn of ["response", "input"]) {
    const sid = W.newSid();
    const id = W.show(sid, entry);
    ok(W.post(sid, id, entry, {}, { notes: { [W.questionOf(entry)]: "file it later" }, notesIn }), notesIn);
    const { records } = onlyAnswerRow(sid, id);
    assert.deepStrictEqual(records.map((r) => [r.type, r.via]), [["utterance", "dialog-text"]], notesIn);
    assert.ok(records[0].text.includes("file it later"), notesIn);
  }
});
caseEnd();

caseBegin("answers-that-record-nothing", "hooks/record-finding-approval-answer.js");
test("answers-that-record-nothing", () => {
  const title = "Delta finding";
  const claim = W.claimTitle(title);
  const question = (e) => W.questionOf(e);
  const noted = W.confirmGate(title, { recordsApproval: false });
  for (const [name, opts] of [["option only", {}], ["option with a note", { notes: { [question(noted)]: "go ahead" } }]]) {
    const sid = W.newSid();
    const id = W.ask(sid, noted, "File it", opts);
    assert.deepStrictEqual(onlyAnswerRow(sid, id).records, [], `a dialog that records no approval: ${name}`);
  }
  const sid = W.newSid();
  const id = W.show(sid, W.confirmGate(title));
  const before = W.raw(sid);
  ok(W.post(sid, id, W.confirmGate(title), null), "no answer yet");
  ok(W.post(sid, "toolu_unknown", W.confirmGate(title), { [question(noted)]: "File it" }), "no pending row");
  assert.strictEqual(W.raw(sid), before, "neither writes a row");
  assert.deepStrictEqual(W.usable(sid, claim), []);
});
test("the first answer to a dialog counts, a second one does not", () => {
  const entry = W.confirmGate("Epsilon finding");
  for (const [first, second, want] of [["Do not file it", "File it", []], ["File it", "File it", [ONE]]]) {
    const sid = W.newSid();
    const id = W.ask(sid, entry, first);
    ok(W.post(sid, id, entry, { [W.questionOf(entry)]: second }), "second answer");
    assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle("Epsilon finding")), want, `${first}, then ${second}`);
  }
});
caseEnd();

caseBegin("a-shown-dialog-voids-only-its-findings", "hooks/lib/finding-approval/store.js");
test("an item left unchosen loses its earlier approval and utterance; other findings keep theirs", () => {
  const sid = W.newSid();
  W.ask(sid, LIST(), [ALPHA.label, BETA.label, PAIR.label]);
  W.ask(sid, W.finalList([ALPHA, BETA]), [BETA.label]);
  assert.deepStrictEqual(typesFor(sid, [ALPHA, BETA, PAIR]), ["", ONE, ONE], "option approvals");
  const said = W.newSid();
  W.ask(said, LIST(), "file every one of them");
  assert.deepStrictEqual(typesFor(said, [ALPHA, PAIR]), ["utterance", "utterance"], "premise: the utterance is usable");
  W.ask(said, W.finalList([ALPHA, BETA]), [BETA.label]);
  assert.deepStrictEqual(typesFor(said, [ALPHA, BETA, PAIR]), ["", ONE, "utterance"], "utterances");
});
test("a blocking-file approval does not cover an item a later list declined", () => {
  const sid = W.newSid();
  W.ask(sid, W.blockingFile("Zeta finding"), "File an issue");
  assert.deepStrictEqual(typesFor(sid, [ALPHA, PAIR]), [ONE, ONE], "premise: it covers any finding");
  W.ask(sid, W.finalList([ALPHA, BETA]), ["None of these"]);
  assert.deepStrictEqual(typesFor(sid, [ALPHA, BETA, PAIR]), ["", "", ONE]);
});
test("decline-voids-list-approval-by-finding-key", () => {
  const title = "Eta finding";
  const listed = W.item("Eta as noted", undefined, ["dddd4444"]);
  const sid = W.newSid();
  W.ask(sid, W.finalList([listed, ALPHA]), [listed.label, ALPHA.label]);
  assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle(title, listed.keys)), [ONE], "premise: the list approval matches the key");
  W.ask(sid, W.confirmGate(title, { findingKeys: listed.keys }), "Do not file it");
  assert.deepStrictEqual(W.usable(sid, W.claimTitle(title, listed.keys)), []);
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [ONE], "the other item keeps its approval");
});
test("version 1 content is ignored and does not stop later rows from being read", () => {
  const sid = W.newSid();
  W.prompt(sid, "hello");
  const old = { version: 1, session_id: sid, pending: [], records: [{ type: "typed-command", at: new Date().toISOString() }, { type: ONE, dialog_id: W.FINAL, keys: ALPHA.keys, at: new Date().toISOString() }] };
  fs.writeFileSync(W.fileOf(sid, W.APPROVAL), JSON.stringify(old));
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [""], "no approval from version 1");
  W.ask(sid, W.finalList([ALPHA]), [ALPHA.label]);
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [ONE], "the new approval");
});
caseEnd();

caseBegin("jev-answered-dialog-records-nothing", "hooks/record-finding-approval-answer.js");
test("jev-answered-dialog-records-nothing: no approval, and the earlier one stays", () => {
  const title = "Theta finding";
  const DIALOGS = [
    [W.confirmGate(title), "File it"],
    [W.finalList([W.item(title)]), [`File ${title}`]],
    [W.blockingFile(title), "File an issue"],
  ];
  for (const [entry, answer] of DIALOGS) {
    const answers = { [W.questionOf(entry)]: answer };
    for (const how of ["route answered", "answers in the input"]) {
      const sid = W.newSid();
      W.prompt(sid, "/issue-create");
      let id = "toolu_jev";
      if (how === "route answered") W.appendRow(sid, W.APPROVAL, W.pendingRow(sid, id, entry, { route: "answered" }));
      else id = W.show(sid, entry, { answers });
      ok(W.post(sid, id, entry, answers), `${entry.dialog_id}, ${how}`);
      for (const claim of [W.claimTitle(title), W.claimOf(W.item(title))]) {
        assert.deepStrictEqual(W.usableTypes(sid, claim), ["typed-command"], `${entry.dialog_id}, ${how}`);
      }
      assert.deepStrictEqual(W.rows(sid, "answer"), [], `${entry.dialog_id}, ${how}: no answer row`);
    }
  }
});
caseEnd();

caseBegin("late-answer-after-next-prompt-is-not-approval", "hooks/lib/finding-approval/store.js");
const NEXT_PROMPTS = [["/issue-create", ["typed-command"]], ["hello there", ["utterance"]], [UNREADABLE, []]];
const STOPS = [["after reading the pending row", "read", "after"], ["before its append", "append", "before"]];
for (const [stop, op, when] of STOPS) {
  test(`late-answer-after-next-prompt-is-not-approval: the answer hook held ${stop}`, async () => {
    for (const [next, want] of NEXT_PROMPTS) {
      const sid = W.newSid();
      const title = "Iota finding";
      const entry = W.confirmGate(title);
      const id = W.show(sid, entry);
      const oldId = W.promptId(sid);
      const late = W.start([W.HOOKS.post], W.postInput(sid, id, entry, { [W.questionOf(entry)]: "File it" }), [W.gate(op, when, W.APPROVAL, { hold: true })]);
      await late.reached();
      W.prompt(sid, next);
      assert.strictEqual((await late.resume()).status, 0, `${next}: the late hook exits 0`);
      assert.notStrictEqual(W.promptId(sid), oldId, `${next}: the input id changed`);
      assert.strictEqual(onlyAnswerRow(sid, id).prompt_id, oldId, `${next}: the late row carries the id of its pending row`);
      assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle(title)), want, next);
    }
  });
}
caseEnd();

caseBegin("late-pending-after-next-prompt-is-not-approval", "hooks/lib/finding-approval/store.js");
test("late-pending-after-next-prompt-is-not-approval: PreToolUse held after it read the input id", async () => {
  const sid = W.newSid();
  const title = "Kappa finding";
  const entry = W.confirmGate(title);
  W.prompt(sid, "hello");
  const oldId = W.promptId(sid);
  assert.ok(oldId, "premise: the prompt hook left an input id");
  W.issue(sid, entry);
  const late = W.start([W.HOOKS.pre], W.preInput(sid, "toolu_late", entry), [W.gate("read", "after", W.PROMPT, { hold: true })]);
  await late.reached();
  W.prompt(sid, "/issue-create");
  await late.resume();
  const pending = W.rows(sid, "pending").find((p) => p.tool_use_id === "toolu_late");
  assert.strictEqual(pending && pending.prompt_id, oldId, "the pending row carries the id read at the start");
  ok(W.post(sid, "toolu_late", entry, { [W.questionOf(entry)]: "File it" }), "answer");
  assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle(title)), ["typed-command"]);
});
caseEnd();

caseBegin("concurrent-appends-both-kept", "hooks/lib/finding-approval/store.js");
test("concurrent-pending-appends-both-kept", async () => {
  const sid = W.newSid();
  const entries = [W.confirmGate("Lambda finding"), W.confirmGate("Mu finding")];
  W.prompt(sid, "hello");
  entries.forEach((e) => W.issue(sid, e));
  const held = entries.map((e, i) => W.start([W.HOOKS.pre], W.preInput(sid, `toolu_both_${i}`, e), [W.gate("append", "before", W.APPROVAL, { hold: true })]));
  await Promise.all(held.map((h) => h.reached()));
  await Promise.all(held.map((h) => h.resume()));
  assert.deepStrictEqual(W.rows(sid, "pending").map((p) => p.tool_use_id).sort(), ["toolu_both_0", "toolu_both_1"]);
  entries.forEach((e, i) => ok(W.post(sid, `toolu_both_${i}`, e, { [W.questionOf(e)]: "File it" }), `answer ${i}`));
  for (const title of ["Lambda finding", "Mu finding"]) assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle(title)), [ONE], title);
});
test("concurrent-issued-appends-both-kept", async () => {
  const sid = W.newSid();
  W.lib("issued.js");
  const code = "const [f,sid]=process.argv.slice(1);require(f).appendIssued(sid,JSON.parse(require('fs').readFileSync(0,'utf8')))";
  const file = require("node:path").join(W.ROOT, "hooks", "lib", "finding-approval", "issued.js");
  const entries = [W.confirmGate("Nu finding"), W.confirmGate("Xi finding")];
  const held = entries.map((e) => W.start(["-e", code, file, sid], JSON.stringify(e), [W.gate("append", "before", W.ISSUED, { hold: true })]));
  await Promise.all(held.map((h) => h.reached()));
  for (const r of await Promise.all(held.map((h) => h.resume()))) assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  const got = W.lib("issued.js").readIssued(sid, Date.now()).map((e) => W.questionOf(e)).sort();
  assert.deepStrictEqual(got, entries.map((e) => W.questionOf(e)).sort());
});
caseEnd();

caseBegin("append-failure", "hooks/record-finding-approval-answer.js");
test("answer-append-failure-voids-shown-only", () => {
  const sid = W.newSid();
  W.ask(sid, LIST(), [ALPHA.label, PAIR.label]);
  const entry = W.finalList([ALPHA]);
  const id = W.show(sid, entry);
  ok(W.post(sid, id, entry, { [W.questionOf(entry)]: ["None of these"] }, {}, [W.gate("append", "before", W.APPROVAL, { fail: "EPERM" })]), "failed append");
  assert.ok(!W.rows(sid, "answer").some((r) => r.tool_use_id === id), "premise: the declining answer was not written");
  assert.deepStrictEqual(typesFor(sid, [ALPHA, PAIR]), ["", ONE]);
});
test("late-answer-append-failure-keeps-new-approval", async () => {
  const sid = W.newSid();
  const entry = W.confirmGate("Omicron finding");
  const id = W.show(sid, entry);
  const late = W.start([W.HOOKS.post], W.postInput(sid, id, entry, { [W.questionOf(entry)]: "File it" }), [
    W.gate("read", "after", W.APPROVAL, { hold: true }),
    W.gate("append", "before", W.APPROVAL, { fail: "EPERM" }),
  ]);
  await late.reached();
  W.prompt(sid, "/issue-create");
  assert.strictEqual((await late.resume()).status, 0);
  assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle("Omicron finding")), ["typed-command"]);
});
caseEnd();

caseBegin("partial-line-is-ignored", "hooks/lib/finding-approval/store.js");
test("partial-line-is-ignored: a cut row changes nothing and the next row is still read", () => {
  const TABLE = [
    ["cut before prompt_id", '{"event":"answer","tool_use_id":"toolu_cut",'],
    ["cut inside prompt_id", '{"event":"answer","tool_use_id":"toolu_cut","prompt_id":"0123'],
    ["cut after prompt_id", '{"event":"answer","tool_use_id":"toolu_cut","prompt_id":"0123456789abcdef","records":[{"type":'],
  ];
  for (const [name, cut] of TABLE) {
    const sid = W.newSid();
    W.prompt(sid, "/issue-create");
    W.appendRow(sid, W.APPROVAL, cut);
    assert.deepStrictEqual(typesFor(sid, [BETA]), ["typed-command"], `${name}: the new approval stays`);
    W.ask(sid, W.finalList([ALPHA]), [ALPHA.label]);
    assert.deepStrictEqual(typesFor(sid, [ALPHA]), [ONE], `${name}: the next rows are read`);
  }
});
caseEnd();

caseBegin("input-id-file", "hooks/lib/finding-approval/store.js");
test("prompt-file-missing-means-no-approval", () => {
  const sid = W.newSid();
  W.ask(sid, W.finalList([ALPHA]), [ALPHA.label]);
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [ONE], "premise");
  fs.rmSync(W.fileOf(sid, W.PROMPT));
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [""], "missing");
  fs.writeFileSync(W.fileOf(sid, W.PROMPT), "{ not json");
  assert.deepStrictEqual(typesFor(sid, [ALPHA]), [""], "unreadable");
});
test("session-started-by-cross-session-message-records-approval", () => {
  const sid = W.newSid();
  W.prompt(sid, W.fixture("cross-session-message-idle").prompt);
  assert.strictEqual(W.promptId(sid), null, "the message leaves no input id");
  W.ask(sid, W.finalList([ALPHA]), [ALPHA.label]);
  const id = W.promptId(sid);
  assert.ok(id, "PreToolUse created the input id");
  W.ask(sid, W.finalList([BETA]), [BETA.label]);
  assert.strictEqual(W.promptId(sid), id, "an existing id is never replaced by PreToolUse");
  assert.deepStrictEqual(typesFor(sid, [ALPHA, BETA]), [ONE, ONE]);
});
caseEnd();
