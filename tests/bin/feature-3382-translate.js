#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/verbatim-display/translate.js, hooks/lib/verbatim-display/registry.js, hooks/lib/final-report-schema/segments.js, bin/render-final-report.js, bin/session-close-render-sc7.js
// Tags: TL2, final-report, conv-lang, translation, verbatim-display, table-driven, scope:issue-specific, pwsh-not-required
// lang-check: ignore -- the Japanese strings are translation test input.
// #3382: the renderers hand out the prose as a numbered list, merge what comes back into one saved draft, ask
// once for what is missing, and then finish with the source text.
// TL3 gap (what this test does NOT catch):
// - the quality of the translation a model writes, and whether it keeps paths and commands inside a sentence
// Closest-to-action mitigation: both renderers run as child processes on real control and translation files.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const JA = { CONV_LANG: "japanese" };
const P = V.PROSE;
const REPORT_PROSE = [P.title, P.reason, P.bug, P.fenced];

// open(tag) -> a session whose renderer has just answered TRANSLATE, with its draft id and its items.
function open(tag, env = JA) {
  const sid = V.proseSession(tag);
  const r = V.render(sid, V.REPORT, { env });
  assert.strictEqual(r.result, "TRANSLATE", `${tag}: ${r.out} ${r.err}`);
  assert.ok(r.draft, `${tag}: DRAFT= is given`);
  const list = V.items(r);
  const numbers = Object.keys(list);
  assert.ok(numbers.length >= REPORT_PROSE.length, `${tag}: at least ${REPORT_PROSE.length} items`);
  return { sid, draft: r.draft, list, numbers, submit: (value, as = env) => V.submit(sid, V.REPORT, value, as), plain: () => V.render(sid, V.REPORT, { env }) };
}
function expectList(r, result, draft, list, label) {
  assert.strictEqual(r.result, result, `${label}: ${r.out} ${r.err}`);
  assert.strictEqual(r.draft, draft, `${label}: the same draft`);
  assert.deepStrictEqual(V.items(r), list, `${label}: items`);
}
function expectBody(r, label, { untranslated = 0 } = {}) {
  assert.strictEqual(r.result, "BODY", `${label}: ${r.out} ${r.err}`);
  assert.strictEqual(r.status, "unshown", `${label}: STATUS`);
  const m = /^Untranslated items: (\d+)$/m.exec(r.content);
  assert.strictEqual(m ? Number(m[1]) : 0, untranslated, `${label}: untranslated count`);
}
const pick = (list, numbers) => Object.fromEntries(numbers.map((n) => [n, list[n]]));

caseBegin("translate-not-needed", "bin/render-final-report.js");
test("an empty or English CONV_LANG returns the body at once, values as they are", () => {
  // An empty CONV_LANG is filled from the .env of the agents root, so the root has none here.
  const noEnvFile = path.join(V.base().cwd, "root-without-env");
  fs.mkdirSync(noEnvFile, { recursive: true });
  for (const lang of ["", "english"]) {
    const sid = V.proseSession(`en-${lang.length}`);
    V.writeEnvFile(sid, { PR_TITLE: "Keep <BRANCH> and <NEXT_TASKS> as text", BRANCH: "feature/x" });
    const r = V.render(sid, V.REPORT, { env: { CONV_LANG: lang, AGENTS_MAIN_ROOT: V.F.fwd(noEnvFile) } });
    expectBody(r, `CONV_LANG="${lang}"`);
    assert.ok(r.content.includes("Keep <BRANCH> and <NEXT_TASKS> as text"), `CONV_LANG="${lang}": a token shape in a value stays: ${r.content}`);
  }
});
caseEnd();

caseBegin("translate-list", "hooks/lib/final-report-schema/segments.js");
test("the list holds the prose, a fenced sentence included, and no command, path, heading, URL or branch", () => {
  for (const lang of ["japanese", "french"]) {
    const { list } = open(`list-${lang}`, { CONV_LANG: lang });
    const all = Object.values(list);
    for (const prose of REPORT_PROSE) assert.ok(all.some((t) => t.includes(prose)), `${lang}: "${prose}" is listed: ${all.join(" | ")}`);
    for (const fixed of [P.command, P.path, "```", "MERGED", "https://example.com/pull/12", "feature/x"]) {
      assert.ok(!all.some((t) => t.trim() === fixed), `${lang}: "${fixed}" is no item`);
    }
    assert.ok(!all.some((t) => /^#/.test(t.trim())), `${lang}: no heading is listed`);
  }
});
// openNotes(tag, bugs) -> {list, texts, body()} of a report whose Bugs Found section holds the given lines.
const HIGH = "<!-- severity: high -->";
function openNotes(tag, bugs) {
  const sid = V.newSession(tag);
  const notes = path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-backup.md`);
  fs.writeFileSync(notes, `# Worktree Notes\n\n## BugsFound\n${bugs.join("\n")}\n\n## RelatedTasks\n\n## NextTasks\n`);
  V.writeEnvFile(sid, { NOTES_BACKUP_PATH: V.F.fwd(notes) });
  const r = V.render(sid, V.REPORT, { env: JA });
  assert.strictEqual(r.result, "TRANSLATE", `${r.out} ${r.err}`);
  const list = V.items(r);
  return { list, texts: Object.values(list), body: () => {
    const done = V.submit(sid, V.REPORT, { draft: r.draft, items: V.translate(Object.keys(list)) }, JA);
    expectBody(done, tag);
    return done.content;
  } };
}
test("a fenced command line stays as it is, a sentence that starts like one is translated", () => {
  const COMMANDS = ["bin/check-foo.sh --all src/app", "Get-ChildItem -Path src -Recurse", "Get-ChildItem src", "docker stop web",
    "bin/verbatim-display status --session 1234-abcd --kind final-report"];
  const SENTENCES = ["bin/check-foo.sh stops when the list is empty.", "Test-Path returned the wrong answer yesterday.", "Nobody saw the first warning.",
    "bin/foo fails when run", "bin/foo を実行する"];
  const o = openNotes("commands", [`- ${P.bug} ${HIGH}`, "  ```", ...[...COMMANDS, ...SENTENCES, "# run the tests"].map((l) => `  ${l}`), "  ```"]);
  for (const s of [...SENTENCES, "run the tests"]) assert.ok(o.texts.includes(s), `"${s}" is listed: ${o.texts.join(" | ")}`);
  for (const c of COMMANDS) assert.ok(!o.texts.some((t) => t.includes(c)), `"${c}" is no item`);
  const body = o.body();
  for (const c of COMMANDS) assert.ok(body.includes(`\n  ${c}\n`), `"${c}" is kept: ${body}`);
  const comment = Object.keys(o.list).find((n) => o.list[n] === "run the tests");
  assert.ok(body.includes(`\n  # ${V.translated(comment)}\n`), `the comment mark stays before its translation: ${body}`);
});
test("a line that only a fence makes a command is translated outside one, also after a fence that is never closed", () => {
  const LINE = "bin/foo status now";
  const count = (texts) => texts.filter((t) => t === LINE).length;
  assert.strictEqual(count(openNotes("closed", [`- ${P.bug} ${HIGH}`, "  ```", `  ${LINE}`, "  ```"]).texts), 0, "in the fence");
  assert.strictEqual(count(openNotes("outside", [`- ${LINE} ${HIGH}`]).texts), 1, "without a fence");
  assert.strictEqual(count(openNotes("after", [`- ${P.bug} ${HIGH}`, "  ```", `  ${LINE}`, "  ```", `- ${LINE} ${HIGH}`]).texts), 1, "after a closed fence");
  // The blank line ends the item's body in the report, so the closing mark never gets there.
  const cut = openNotes("cut", [`- ${P.bug} ${HIGH}`, "  ```", `  ${LINE}`, "", "  git status", "  ```", `- ${LINE} ${HIGH}`]);
  assert.strictEqual(count(cut.texts), 1, `only the next item is listed: ${cut.texts.join(" | ")}`);
  const body = cut.body();
  assert.strictEqual(body.split("```").length - 1, 1, `fixture: the fence stays open: ${body}`);
  assert.ok(body.includes(`\n  ${LINE}\n`), `the fenced line is kept: ${body}`);
});
test("without a supervisor state both (not run) values are listed, and no (none) is", () => {
  const sid = V.proseSession("no-supervisor");
  fs.rmSync(V.supervisorPath(sid));
  const r = V.render(sid, V.REPORT, { env: JA });
  assert.strictEqual(r.result, "TRANSLATE", `${r.out} ${r.err}`);
  const list = V.items(r);
  const notRun = Object.keys(list).filter((n) => list[n] === "(not run)");
  assert.strictEqual(notRun.length, 2, `alert and audit: ${Object.values(list).join(" | ")}`);
  assert.ok(!Object.values(list).some((t) => t.includes("(none)")), `no (none) is listed: ${Object.values(list).join(" | ")}`);
  const body = V.submit(sid, V.REPORT, { draft: r.draft, items: V.translate(Object.keys(list)) }, JA);
  expectBody(body, "no-supervisor");
  assert.ok(!body.content.includes("(not run)"), `both are translated: ${body.content}`);
  assert.ok(body.content.includes("(none)"), "a (none) value stays");
});
test("the labels of the unverified lines stay English, and only their text is translated", () => {
  const sid = V.proseSession("labels");
  const note = (step, key, value) => ({ kind: "step_annotation", step, key, value, origin: "mark-step", provenance: "declared" });
  V.F.append(sid, [note("run_tests", "completion_basis", "unrunnable-accepted"), note("run_tests", "unrunnable_count", 2),
    note("run_tests", "unrunnable_accept_reason", "no runner here"), note("write_code", "reproduction_waiver", "the device is away")]);
  const r = V.render(sid, V.REPORT, { env: JA });
  assert.strictEqual(r.result, "TRANSLATE", `${r.out} ${r.err}`);
  const list = V.items(r);
  const body = V.submit(sid, V.REPORT, { draft: r.draft, items: V.translate(Object.keys(list)) }, JA);
  expectBody(body, "labels");
  for (const [label, text] of [["Unverified tests:", "no runner here"], ["Unverified reproduction:", "the device is away"]]) {
    const n = Object.keys(list).find((k) => list[k].includes(text));
    assert.ok(n, `${label} the text is listed: ${Object.values(list).join(" | ")}`);
    assert.ok(!list[n].includes(label), `${label} the label is not in the item: ${list[n]}`);
    assert.ok(body.content.includes(`- ${label} ${V.translated(n)}`), `${label} the English label stands before the translation: ${body.content}`);
  }
});
caseEnd();

caseBegin("translate-complete", "hooks/lib/verbatim-display/translate.js");
test("a complete submission gives the body, registers it and clears the draft", () => {
  const o = open("complete");
  const items = V.translate(o.numbers);
  items[o.numbers[0]] = "one\nline\r\nonly";
  const r = o.submit({ draft: o.draft, items });
  expectBody(r, "complete");
  assert.ok(r.content.includes("one line only"), `line breaks become spaces: ${r.content}`);
  for (const n of o.numbers.slice(1)) assert.ok(r.content.includes(V.translated(n)), `item ${n} is translated`);
  for (const prose of REPORT_PROSE) assert.ok(!r.content.includes(prose), `"${prose}" is replaced`);
  for (const kept of [P.command, P.path, "### Merged PR", "https://example.com/pull/12"]) assert.ok(r.content.includes(kept), `${kept} is kept`);
  const reg = V.readRegistry(o.sid, V.REPORT);
  assert.strictEqual(reg.draft, null, "the draft is cleared");
  assert.strictEqual(reg.entries.length, 1, "one registration");
  assert.strictEqual(o.submit({ draft: "other", items: {} }).content, r.content, "a registered body is returned whatever is submitted");
});
test("a translation equal to the source counts as given", () => {
  const o = open("same");
  expectBody(o.submit({ draft: o.draft, items: o.list }), "same text");
});
caseEnd();

caseBegin("translate-missing-and-merge", "hooks/lib/verbatim-display/translate.js");
test("missing and empty items are asked for once, and what came earlier is merged", () => {
  const o = open("merge");
  const [a, b, ...rest] = o.numbers;
  const r = o.submit({ draft: o.draft, items: { ...V.translate(rest), [b]: "  " } });
  expectList(r, "MISSING", o.draft, pick(o.list, [a, b]), "one absent, one empty");
  expectList(o.plain(), "MISSING", o.draft, pick(o.list, [a, b]), "without a submission");
  const done = o.submit({ draft: o.draft, items: V.translate([a, b]) });
  expectBody(done, "only the missing items submitted");
  for (const n of o.numbers) assert.ok(done.content.includes(V.translated(n)), `item ${n} is merged`);
});
test("items missing again stay in the source language and are counted after the merge", () => {
  const o = open("again");
  const [a, b, c, ...rest] = o.numbers;
  assert.strictEqual(o.submit({ draft: o.draft, items: V.translate(rest) }).result, "MISSING", "first submission");
  const r = o.submit({ draft: o.draft, items: V.translate([c]) });
  expectBody(r, "second submission", { untranslated: 2 });
  for (const n of [a, b]) assert.ok(r.content.includes(o.list[n]), `item ${n} keeps its source`);
  for (const n of [c, ...rest]) assert.ok(r.content.includes(V.translated(n)), `item ${n} is translated`);
});
caseEnd();

caseBegin("translate-other-draft", "hooks/lib/verbatim-display/translate.js");
test("a submission for another draft is neither merged nor counted, before and after the return", () => {
  const o = open("other");
  const foreign = { draft: "00000000-other", items: V.translate(o.numbers) };
  for (const time of ["first", "second"]) expectList(o.submit(foreign), "TRANSLATE", o.draft, o.list, `${time} foreign submission`);
  const [a, b, ...rest] = o.numbers;
  assert.strictEqual(o.submit({ draft: o.draft, items: V.translate(rest) }).result, "MISSING", "the first own submission is the first counted");
  for (const time of ["first", "second"]) expectList(o.submit(foreign), "MISSING", o.draft, pick(o.list, [a, b]), `${time} foreign submission after the return`);
  expectBody(o.submit({ draft: o.draft, items: V.translate([a, b]) }), "the missing items");
});
caseEnd();

caseBegin("translate-malformed", "hooks/lib/verbatim-display/translate.js");
test("no draft id or broken JSON is a submission with every item missing", () => {
  for (const [name, value] of [["no draft id", (o) => ({ items: V.translate(o.numbers) })], ["broken JSON", () => "{ not json"]]) {
    const o = open("malformed");
    expectList(o.submit(value(o)), "MISSING", o.draft, o.list, `${name}, first`);
    const r = o.submit(value(o));
    expectBody(r, `${name}, second`, { untranslated: o.numbers.length });
    for (const prose of REPORT_PROSE) assert.ok(r.content.includes(prose), `${name}: "${prose}" stays`);
  }
});
caseEnd();

caseBegin("translate-draft-reuse", "hooks/lib/verbatim-display/registry.js");
test("the saved draft is used again after the inputs change, and is dropped with its cycle", () => {
  const o = open("reuse");
  V.writeEnvFile(o.sid, { PR_TITLE: "Another title altogether" });
  expectList(o.plain(), "TRANSLATE", o.draft, o.list, "rendered again");
  assert.strictEqual(V.status(o.sid).status, "none", "a draft alone is no registration");
  V.nextCycle(o.sid);
  V.writeEnvFile(o.sid, { PR_TITLE: "Another title altogether" });
  const r = o.submit({ draft: o.draft, items: V.translate(o.numbers) });
  assert.strictEqual(r.result, "TRANSLATE", `the next cycle starts over: ${r.out} ${r.err}`);
  assert.notStrictEqual(r.draft, o.draft, "a new draft id");
  assert.ok(Object.values(V.items(r)).some((t) => t.includes("Another title altogether")), "the new source is listed");
});
caseEnd();

caseBegin("translate-findings", "bin/session-close-render-sc7.js");
test("the findings renderer uses the same exchange, and answers NONE without findings", () => {
  const sid = V.newSession("findings");
  const none = V.render(sid, V.FINDINGS, { env: JA });
  assert.strictEqual(none.result, "NONE", `no findings: ${none.out} ${none.err}`);
  V.addFindings(sid);
  const r = V.render(sid, V.FINDINGS, { env: JA });
  assert.strictEqual(r.result, "TRANSLATE", `${r.out} ${r.err}`);
  const numbers = Object.keys(V.items(r));
  const missing = V.submit(sid, V.FINDINGS, { draft: r.draft, items: {} }, JA);
  expectList(missing, "MISSING", r.draft, V.items(r), "nothing translated");
  const body = V.submit(sid, V.FINDINGS, { draft: r.draft, items: V.translate(numbers) }, JA);
  expectBody(body, "findings");
  for (const n of numbers) assert.ok(body.content.includes(V.translated(n)), `item ${n} is translated`);
});
caseEnd();
