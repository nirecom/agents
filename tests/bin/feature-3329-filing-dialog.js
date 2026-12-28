"use strict";
// tests/bin/feature-3329-filing-dialog.js
// Tests: bin/filing-approval-dialog, bin/lib/filing-dialog.js, bin/lib/filing-claim.js, bin/worktree-notes-triage.js
// Tags: TL2, bin, finding-approval, dialog-payload, issued-record, bilingual, concurrency, table-driven, scope:issue-specific, pwsh-not-required
// #3329: the scripts print each approval dialog as one AskUserQuestion payload and leave an issued
// record whose approvals cover only what the user was shown.
// TL3 gap: the payload rendered by a real AskUserQuestion dialog (tests/hooks/TL3-hook-finding-approval-answer.sh).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("./feature-3329-filing-dialog/fixture");
const { NOTICE } = require("./feature-3329-filing-dialog/unjudged-notice");
const { W } = X;
after(() => { W.cleanup(); restore(); });

const TITLE = "Alpha finding";
const K1 = "0a1b2c3d4e5f";
const K2 = "1b2c3d4e5f60";
const squash = (s) => s.trim().replace(/\s+/g, " ");
const labelsOf = (q) => q.options.map((o) => o.label);
const approving = (entry) => entry.approvals.flat().filter((a) => a.approve);
const sorted = (keys) => [...keys].sort();
const ask = (args, env) => X.dialog(W.newSid(), args, env);

// wellFormed({payload, entry}, source) — AskUserQuestion takes it as it is, and the record repeats it.
function wellFormed({ payload, entry }, source) {
  assert.deepStrictEqual(Object.keys(payload).sort(), ["metadata", "questions"]);
  assert.strictEqual(payload.metadata.source, source);
  assert.ok(payload.questions.length >= 1 && payload.questions.length <= 4, "1 to 4 questions");
  for (const q of payload.questions) {
    assert.ok(q.question.trim() !== "" && q.header.trim() !== "" && q.header.length <= 12, JSON.stringify(q));
    assert.strictEqual(typeof q.multiSelect, "boolean");
    assert.ok(q.options.length >= 2 && q.options.length <= 4, "2 to 4 options");
    for (const o of q.options) assert.ok(o.label.trim() !== "" && typeof o.description === "string", JSON.stringify(o));
  }
  assert.strictEqual(entry.dialog_id, source);
  assert.deepStrictEqual(entry.questions, payload.questions);
  assert.deepStrictEqual(entry.approvals.map((a) => a.length), payload.questions.map((q) => q.options.length));
  assert.ok(Math.abs(Date.now() - Date.parse(entry.at)) < 120000, `at (${entry.at})`);
}
// listOf(groups, env) — the consulted final list of these findings, in a new session.
function listOf(groups, env) {
  const n = X.notes(groups.flat());
  return { n, ...X.listDialog(n, W.newSid(), groups, env) };
}

caseBegin("payload-carries-dialog-source", "bin/filing-approval-dialog");
test("payload-carries-dialog-source: each script prints one payload with its id and leaves its record", () => {
  const f = X.finding(TITLE);
  const rows = [["confirm-gate", X.confirmArgs(f), W.CONFIRM], ["blocking-file", X.blockingArgs(TITLE), W.BLOCKING], ["final-list-item", X.itemArgs(f), W.FINAL]];
  for (const [name, args, source] of rows) {
    const d = ask(args);
    wellFormed(d, source);
    assert.strictEqual(d.payload.questions.length, 1, name);
    assert.strictEqual(approving(d.entry).length, 1, `${name}: one approving option`);
    assert.strictEqual(d.entry.approvals[0].length, 2, `${name}: and one that declines`);
    assert.ok(JSON.stringify(d.payload.questions).includes(TITLE), `${name}: the title is shown`);
    assert.ok(d.entry.shown.some((s) => s.title === TITLE), `${name}: the title is recorded`);
    assert.strictEqual(d.entry.records_approval, true, name);
  }
});
test("confirm-gate offers two options and shows the title in the question", () => {
  const { payload } = ask(X.confirmArgs(X.finding(TITLE)));
  assert.strictEqual(payload.questions[0].options.length, 2);
  assert.strictEqual(payload.questions[0].multiSelect, false);
  assert.ok(payload.questions[0].question.includes(TITLE));
});
test("--text-unjudged changes the words only", () => {
  const f = X.finding(TITLE);
  for (const make of [X.confirmArgs, X.itemArgs]) {
    const plain = ask(make(f, { keys: [K1] }));
    const told = ask(make(f, { keys: [K1], unjudged: true }));
    assert.notDeepStrictEqual(told.payload.questions, plain.payload.questions);
    assert.deepStrictEqual(approving(told.entry), approving(plain.entry));
    assert.deepStrictEqual(told.entry.shown_keys, plain.entry.shown_keys);
  }
});
test("--text-unjudged tells the user that the text was not judged and that an option is enough", () => {
  const f = X.finding(TITLE);
  for (const make of [X.confirmArgs, X.itemArgs]) {
    for (const [lang, { unjudged, goesOn, asksMore }] of Object.entries(NOTICE)) {
      const textOf = (opts) => {
        const { payload, entry } = ask(make(f, opts), { CONV_LANG: lang });
        return [payload.questions[0].question, `${entry.dialog_id}, ${lang}`];
      };
      const [told, name] = textOf({ unjudged: true });
      assert.match(told, unjudged, `${name}: the text could not be judged`);
      assert.match(told, goesOn, `${name}: answering with an option goes on`);
      assert.doesNotMatch(told, asksMore, `${name}: nothing has to be written as well`);
      assert.doesNotMatch(textOf({})[0], unjudged, `${name}: without the flag, no such notice`);
    }
  }
});
caseEnd();

caseBegin("approval-key-is-shown-title", "bin/lib/filing-claim.js");
test("approval-key-is-shown-title: extra finding keys are shown keys, never approval keys", () => {
  const f = X.finding(TITLE);
  for (const make of [X.confirmArgs, X.itemArgs]) {
    for (const keys of [[], [K1], [K1, K2]]) {
      const { entry } = ask(make(f, { keys }));
      const name = `${entry.dialog_id}, ${keys.length} keys`;
      assert.deepStrictEqual(approving(entry).map((a) => a.keys), [[W.titleKey(TITLE)]], name);
      assert.deepStrictEqual(sorted(entry.shown_keys), sorted([W.titleKey(TITLE), ...keys]), name);
    }
  }
});
test("blocking-file approves without a key and shows the key of its title", () => {
  const { entry } = ask(X.blockingArgs(TITLE));
  assert.deepStrictEqual(approving(entry).map((a) => a.keys), [null]);
  assert.deepStrictEqual(entry.shown_keys, [W.titleKey(TITLE)]);
});
test("the title comes from the reviewed file when the final names one that exists, else from --claim", () => {
  const reviewed = X.finding(TITLE);
  const other = X.survey("Other finding");
  const gone = X.survey("Gone finding");
  const goneFinal = X.finalOf(gone);
  fs.rmSync(gone);
  for (const [name, final, want] of [["reviewed file", reviewed.final, TITLE], ["reviewed file gone", goneFinal, "Other finding"]]) {
    const { payload, entry } = ask(X.confirmArgs({ final, claim: other }));
    assert.ok(payload.questions[0].question.includes(want), `${name}: ${payload.questions[0].question}`);
    assert.deepStrictEqual(approving(entry)[0].keys, [W.titleKey(want)], name);
  }
});
caseEnd();

caseBegin("confirm-gate-question", "bin/filing-approval-dialog");
test("disputed: the question carries the survey's and the reviewer's verdicts", () => {
  const claim = X.survey(TITLE);
  const final = X.finalOf(claim, { status: "disputed", verdict: "reopen", surveyVerdict: "reopen", reviewVerdict: "make-parent" });
  const q = ask(X.confirmArgs({ claim, final }, { reasons: "G0,G1,G2" })).payload.questions[0].question;
  assert.ok(q.includes("reopen") && q.includes("make-parent"), q);
});
test("the question tells which checks fired", () => {
  const f = X.finding(TITLE);
  const questions = ["G0", "G1", "G2", "G3", "G4", "G0,G1"].map((reasons) => ask(X.confirmArgs(f, { reasons })).payload.questions[0].question);
  assert.strictEqual(new Set(questions.map(squash)).size, questions.length, JSON.stringify(questions));
});
test("the answer is recorded only when G0 or G3 fired", () => {
  const f = X.finding(TITLE);
  for (const [reasons, want] of [["G0", true], ["G3", true], ["G1,G0", true], ["G1", false], ["G2", false], ["G4", false], ["G1,G2,G4", false]]) {
    assert.strictEqual(ask(X.confirmArgs(f, { reasons })).entry.records_approval, want, reasons);
  }
});
test("G3: a missing or broken final still prints the payload, titled from --claim", () => {
  const claim = X.survey(TITLE);
  for (const [name, final] of [["missing", X.scratch("no-final.json")], ["broken", X.writeFile("broken.json", "{\"verdict\":")], ["not an object", X.writeFile("null.json", "null")]]) {
    const d = ask(X.confirmArgs({ claim, final }, { reasons: "G3" }));
    wellFormed(d, W.CONFIRM);
    assert.ok(d.payload.questions[0].question.includes(TITLE), name);
    assert.deepStrictEqual(approving(d.entry).map((a) => a.keys), [[W.titleKey(TITLE)]], name);
    assert.strictEqual(d.entry.records_approval, true, name);
  }
});
caseEnd();

caseBegin("dialog-language", "bin/lib/filing-dialog.js");
test("the words follow CONV_LANG; the approval does not", () => {
  const f = X.finding(TITLE);
  const kana = /[\u3040-\u30ff]/;
  for (const args of [X.confirmArgs(f), X.confirmArgs(f, { reasons: "G3" }), X.itemArgs(f), X.blockingArgs(TITLE)]) {
    const ja = ask(args, { CONV_LANG: "japanese" });
    const en = ask(args, { CONV_LANG: "english" });
    const other = ask(args, { CONV_LANG: "french" });
    assert.ok(kana.test(ja.payload.questions[0].question), `${args[0]}: ${ja.payload.questions[0].question}`);
    assert.ok(!kana.test(JSON.stringify(en.payload)), `${args[0]}: ${JSON.stringify(en.payload)}`);
    assert.deepStrictEqual(other.payload, en.payload, `${args[0]}: any other language reads English`);
    assert.deepStrictEqual(ja.entry.approvals, en.entry.approvals);
    wellFormed(ja, en.payload.metadata.source);
  }
});
caseEnd();

caseBegin("final-list-item-into", "bin/filing-approval-dialog");
test("final-list-item-into: the dialog asks about a comment on #N, with one approving and one declining option", () => {
  const f = X.finding(TITLE);
  for (const lang of ["japanese", "english"]) {
    for (const unjudged of [false, true]) {
      const name = `${lang}, unjudged ${unjudged}`;
      const args = X.itemArgs(f, { keys: [K1], unjudged });
      const plain = ask(args, { CONV_LANG: lang });
      const into = ask([...args, "--into", "21"], { CONV_LANG: lang });
      wellFormed(into, W.FINAL);
      const [q] = into.payload.questions;
      assert.ok(/#21(?!\d)/.test(q.question) && q.question.includes(TITLE), `${name}: ${q.question}`);
      assert.ok(!plain.payload.questions[0].question.includes("#21"), `${name}: no target without --into`);
      assert.strictEqual(q.options.length, 2, name);
      assert.deepStrictEqual(into.entry.approvals, [[{ approve: true, keys: [W.titleKey(TITLE)] }, { approve: false, keys: null }]], name);
      assert.ok(!labelsOf(q).some((l) => labelsOf(plain.payload.questions[0]).includes(l)), `${name}: the options are not those of creating an issue`);
      assert.deepStrictEqual(into.entry.shown_keys, plain.entry.shown_keys, name);
    }
  }
});
caseEnd();

caseBegin("no-payload-exits", "bin/filing-approval-dialog");
const f0 = X.finding(TITLE);
const BAD_ARGS = [
  ["no subcommand", []],
  ["unknown subcommand", ["other", "--title", TITLE]],
  ["confirm-gate without --final", ["confirm-gate", "--claim", f0.claim, "--reasons", "G0"]],
  ["confirm-gate without --claim", ["confirm-gate", "--final", f0.final, "--reasons", "G0"]],
  ["confirm-gate without --reasons", ["confirm-gate", "--final", f0.final, "--claim", f0.claim]],
  ["final-list-item without --claim", ["final-list-item", "--finding-key", K1]],
  ["blocking-file without --title", ["blocking-file"]],
  ["--finding-key without a value", [...X.itemArgs(f0), "--finding-key"]],
  ["unknown flag", [...X.confirmArgs(f0), "--force"]],
  ...["abc", "#21", "21x", "0", "-1", "2.5", "21\n22", " 21", ""].map((n) => [`--into ${JSON.stringify(n)}`, [...X.itemArgs(f0), "--into", n]]),
  ["--into without a value", [...X.itemArgs(f0), "--into"]],
  ["--into given twice", [...X.itemArgs(f0), "--into", "21", "--into", "22"]],
  ["--into on confirm-gate", [...X.confirmArgs(f0), "--into", "21"]],
];
const missingFinal = X.scratch("no-final.json");
const NO_TITLE = [
  ["claim file missing", X.scratch("no-claim.json")],
  ["claim is broken JSON", X.writeFile("broken-claim.json", "{\"title\":")],
  ["claim has no title", X.writeFile("untitled.json", JSON.stringify({ proposal: { body: "x" } }))],
  ["claim title is blank", X.writeFile("blank.json", JSON.stringify({ title: "  ", proposal: { title: "  " } }))],
].flatMap(([name, claim]) => [[`confirm-gate, ${name}`, X.confirmArgs({ final: missingFinal, claim }, { reasons: "G3" })], [`final-list-item, ${name}`, X.itemArgs({ claim })]]);
function refused(r, name) {
  assert.ok(Number.isInteger(r.status) && r.status !== 0, `${name}: non-zero exit (${r.status})`);
  assert.strictEqual(r.stdout.trim(), "", `${name}: no payload`);
  assert.ok(r.stderr.includes("/issue-create"), `${name}: the way out on stderr (${r.stderr.slice(0, 300)})`);
}
for (const [group, rows] of [["wrong arguments", BAD_ARGS], ["no title", [...NO_TITLE, ["blocking-file, blank title", X.blockingArgs("  ")]]]]) {
  test(`${group}: no payload, no issued record, non-zero exit`, () => {
    for (const [name, args] of rows) {
      const sid = W.newSid();
      refused(X.runDialog(sid, args), name);
      assert.deepStrictEqual(X.issuedRows(sid), [], name);
    }
  });
}
test("no session id, or an issued record that cannot be written: no payload, non-zero exit", () => {
  for (const args of [X.confirmArgs(f0), X.itemArgs(f0), X.blockingArgs(TITLE)]) {
    refused(X.runDialog(null, args), `${args[0]}: no session id`);
    const sid = W.newSid();
    fs.mkdirSync(W.fileOf(sid, W.ISSUED));
    refused(X.runDialog(sid, args), `${args[0]}: record unwritable`);
  }
});
test("the final list too prints no payload when its record cannot be written", () => {
  const n = X.notes([TITLE, "Beta finding"]);
  const sid = W.newSid();
  X.decide(n, sid, [[TITLE], ["Beta finding"]]);
  fs.mkdirSync(W.fileOf(sid, W.ISSUED));
  const r = X.consult(n, sid, "dialog");
  assert.notStrictEqual(r.status, 0);
  assert.ok(!r.stdout.includes("\"questions\""), r.stdout.slice(0, 300));
});
caseEnd();

caseBegin("final-list-payload", "bin/worktree-notes-triage.js");
test("final-list-labels-have-no-tag: labels carry no key, and the record holds each item's key set", () => {
  const { n, payload, entry } = listOf([[TITLE, "Beta finding"], ["Gamma finding"], ["Delta finding"], ["Epsilon finding"], ["Zeta finding"]]);
  wellFormed({ payload, entry }, W.FINAL);
  assert.ok(!/\[kb?:/.test(JSON.stringify(payload)), JSON.stringify(payload));
  for (const key of Object.values(n.keys)) assert.ok(!payload.questions.flatMap(labelsOf).some((l) => l.includes(key)), `no key ${key} in a label`);
  const want = [[TITLE, "Beta finding"], ["Gamma finding"], ["Delta finding"], ["Epsilon finding"], ["Zeta finding"]].map((g) => sorted(g.map((t) => n.keys[t])));
  assert.deepStrictEqual(approving(entry).map((a) => sorted(a.keys)).sort(), want.sort());
  assert.deepStrictEqual(sorted(entry.shown_keys), sorted(Object.values(n.keys)));
  assert.strictEqual(entry.records_approval, true);
  const words = payload.questions.map((q) => squash(q.question));
  assert.ok(words.length > 1, "premise: more than one question");
  assert.strictEqual(new Set(words).size, words.length, "no two questions read the same");
});
test("the approving option of an item names that item", () => {
  const { n, payload, entry } = listOf([[TITLE], ["Beta finding"], ["Gamma finding"]]);
  for (const [title, key] of Object.entries(n.keys)) {
    const hits = payload.questions.flatMap((q, i) => q.options.filter((_, j) => (entry.approvals[i][j].keys || []).includes(key)));
    assert.strictEqual(hits.length, 1, title);
    assert.ok(hits[0].label.includes(title), hits[0].label);
  }
});
test("labels that become equal once cut to 80 characters are told apart", () => {
  const long = `Long ${"word ".repeat(30)}end`;
  const { payload } = listOf([[`${long} one`], [`${long} two`]]);
  const labels = payload.questions.flatMap(labelsOf).map(squash);
  assert.strictEqual(new Set(labels).size, labels.length, JSON.stringify(labels));
  const { payload: single } = listOf([[`${long} one`], ["Beta finding"]]);
  for (const l of single.questions.flatMap(labelsOf)) assert.ok(l.length <= 80, `${l.length}: ${l}`);
});
test("no two sets of options read the same once joined with commas", () => {
  const { payload } = listOf([["Gamma"], ["Delta"], ["Gamma, Delta"]]);
  let checked = 0;
  for (const q of payload.questions) {
    const labels = labelsOf(q);
    const joined = [];
    for (let bits = 1; bits < 2 ** labels.length; bits++) joined.push(squash(labels.filter((_, i) => bits & (2 ** i)).join(", ")));
    assert.strictEqual(new Set(joined).size, joined.length, JSON.stringify(labels));
    checked = Math.max(checked, labels.length);
  }
  assert.ok(checked >= 3,"premise: the three findings share one question");
});
test("the final list follows CONV_LANG", () => {
  const groups = [[TITLE], ["Beta finding"]];
  const ja = listOf(groups, { CONV_LANG: "japanese" }).payload;
  const en = listOf(groups, { CONV_LANG: "english" }).payload;
  assert.ok(/[\u3040-\u30ff]/.test(ja.questions[0].question), ja.questions[0].question);
  assert.ok(!/[\u3040-\u30ff]/.test(JSON.stringify(en)), JSON.stringify(en));
});
caseEnd();

caseBegin("concurrent-issued-appends-both-kept", "bin/lib/filing-dialog.js");
test("concurrent-issued-appends-both-kept: scripts running at once each leave a readable record", async () => {
  const sid = W.newSid();
  const titles = Array.from({ length: 6 }, (_, i) => `Finding number ${i}`);
  const codes = await Promise.all(titles.map((t) => X.startDialog(sid, X.blockingArgs(t))));
  assert.deepStrictEqual(codes, titles.map(() => 0));
  assert.deepStrictEqual(sorted(X.issuedRows(sid).map((r) => r.shown[0].title)), titles);
  assert.deepStrictEqual(fs.readdirSync(process.env.WORKFLOW_STATE_DIR).filter((n) => n.startsWith(sid)), [path.basename(W.fileOf(sid, W.ISSUED))]);
});
caseEnd();
