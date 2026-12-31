"use strict";
// Tests: bin/lib/pm-dashboard/render.js
// Tags: TL1, scope:issue-specific, issue-2944, pm-dashboard, render, markdown-table
// #2944: the text of the PM dashboard. renderDashboard({tables, homeRepo, lang, issues, unreadable}) -> string:
//   tables      pm.sequence.tables as stored; lang "japanese" or null (English)
//   issues      {"owner/repo#N" (lower case): {state: "OPEN"|"CLOSED"|null, title: string|null,
//               status: {kind: "pr", number, repo} | {kind: "running"|"not-started"|"unknown"}}}; a blocker needs state only
//   unreadable  the reasons to show below the tables
// lang-check: ignore -- the Japanese literals are the output under test.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const D = require("../lib/pm-dashboard-fixture");

after(isolate());
const { row, table, readBoard, rowOf, refsIn } = D;
const R = D.P.load("bin/lib/pm-dashboard/render.js");
const JA = "japanese";
const OPEN = { kind: "not-started" };
const open = (title, status = OPEN) => ({ state: "OPEN", title, status });
const CLOSED = { state: "CLOSED", title: "Finished work", status: OPEN };

// draw(tables, issues, opts) -> the text; issues are keyed by N (the home repository) or owner/repo#N.
function draw(tables, issues, { lang = null, unreadable = [] } = {}) {
  const keyed = Object.fromEntries(Object.entries(issues).map(([k, v]) => [(k.includes("#") ? k : `${D.HOME_REPO}#${k}`).toLowerCase(), v]));
  return R.renderDashboard({ tables, homeRepo: D.HOME_REPO, lang, issues: keyed, unreadable });
}
const board = (...args) => readBoard(draw(...args));
const one = (issue, lang) => rowOf(board([table("T", "#500", [row(1)])], { 1: issue }, { lang }), "#1");

caseBegin("lead-line", "bin/lib/pm-dashboard/render.js");
test("one fixed line leads every dashboard, once, in the language asked for", () => {
  const leads = {};
  for (const lang of [null, JA]) {
    const small = draw([table("T", "#500", [row(1)])], { 1: open("One") }, { lang });
    const large = draw([table("A", "#500", [row(1)], [row(2)]), table("B", "#600", [row(3)])],
      { 1: open("One"), 2: open("Two"), 3: open("Three") }, { lang, unreadable: ["a reason"] });
    const lead = small.split("\n")[0];
    assert.strictEqual(readBoard(small).lead, lead.trim(), "the line comes first");
    assert.strictEqual(large.split("\n")[0], lead, "the line does not depend on the content");
    assert.strictEqual(large.split(lead).length, 2, "the line is there once");
    leads[lang] = lead;
  }
  assert.match(leads[JA], /[\u3040-\u30ff\u4e00-\u9fff]/);
  assert.doesNotMatch(leads.null, /[^\x20-\x7e]/);
});
caseEnd();

caseBegin("one-table-per-wave", "bin/lib/pm-dashboard/render.js");
test("five sequence tables give one table per wave number, rows in the stored order", () => {
  const tables = [
    table("A", "#500", [row(9), row(2)], [row(11)]),
    table("B", "#600", [row(1)], [row(12)], [row(21)]),
    table("C", "#700", [row(7)]),
    table("D", undefined, [row(3)], [row(10)]),
    table("E", "#800", [row(5)]),
  ];
  const issues = Object.fromEntries([9, 2, 11, 1, 12, 21, 7, 3, 10, 5].map((n) => [n, open(`Title ${n}`)]));
  const b = board(tables, issues);
  assert.deepStrictEqual(b.waves.map((w) => [w.n, w.rows.map((r) => r[0])]), [
    [1, ["#9", "#2", "#1", "#7", "#3", "#5"]], [2, ["#11", "#12", "#10"]], [3, ["#21"]],
  ]);
  assert.deepStrictEqual(b.waves[0].rows.map((r) => r[1]), ["#500", "#500", "#600", "#700", "D", "#800"]);
  assert.deepStrictEqual(b.below, []);
});
caseEnd();

caseBegin("columns", "bin/lib/pm-dashboard/render.js");
test("the columns keep their order and names in both languages", () => {
  const tables = [table("T", "#500", [row(1)])];
  assert.deepStrictEqual(board(tables, { 1: open("One") }, { lang: JA }).waves[0].header, ["issue", "meta", "状態", "内容", "待ち"]);
  assert.deepStrictEqual(board(tables, { 1: open("One") }).waves[0].header, ["issue", "meta", "status", "title", "waits for"]);
});
test("the title column holds the issue title, never the stored reason", () => {
  const text = draw([table("T", "#500", [row(1)])], { 1: open("Real title") });
  assert.strictEqual(rowOf(readBoard(text), "#1").title, "Real title");
  assert.doesNotMatch(text, /stored reason/);
});
test("the meta column falls back to the table title when the table has no meta", () => {
  const b = board([table("Loose work", undefined, [row(1)]), table("Hidden", "#500", [row(2)])], { 1: open("One"), 2: open("Two") });
  assert.deepStrictEqual(["#1", "#2"].map((n) => rowOf(b, n).meta), ["Loose work", "#500"]);
});
caseEnd();

caseBegin("status-values", "bin/lib/pm-dashboard/render.js");
test("each status has its value in both languages", () => {
  const rows = [
    [{ kind: "pr", number: 77, repo: D.HOME_REPO }, "PR #77", "PR #77"],
    [{ kind: "pr", number: 78, repo: "example/other" }, "PR example/other#78", "PR example/other#78"],
    [{ kind: "running" }, "▶ 進行中", "▶ in progress"],
    [{ kind: "not-started" }, "未着手", "not started"],
    [{ kind: "unknown" }, "不明", "unknown"],
  ];
  for (const [status, ja, en] of rows) {
    assert.strictEqual(one(open("One", status), JA).status, ja);
    assert.strictEqual(one(open("One", status)).status, en);
  }
});
caseEnd();

caseBegin("waits-column", "bin/lib/pm-dashboard/render.js");
test("only blockers that are not closed are named; one whose state is unreadable stays", () => {
  const tables = [table("T", "#500", [row(1), row(2, 9), row(3, 8, 9, 7), row(4, 6), row(5, "example/other#8")])];
  const issues = { 1: open("One"), 2: open("Two"), 3: open("Three"), 4: open("Four"), 5: open("Five"), 7: { state: "OPEN" }, 8: { state: "OPEN" }, 9: { state: "CLOSED" }, 6: { state: null }, "example/other#8": { state: "OPEN" } };
  const ja = board(tables, issues, { lang: JA });
  const en = board(tables, issues);
  for (const n of ["#1", "#2"]) assert.deepStrictEqual([rowOf(ja, n).waits, rowOf(en, n).waits], ["なし", "none"], n);
  for (const b of [ja, en]) {
    assert.match(rowOf(b, "#3").waits, /^← #/);
    assert.deepStrictEqual(refsIn(rowOf(b, "#3").waits), ["#8", "#7"]);
    assert.strictEqual(rowOf(b, "#4").waits, "← #6");
    assert.strictEqual(rowOf(b, "#5").waits, "← example/other#8");
  }
});
test("a blocker nothing was read about stays named", () => {
  assert.strictEqual(rowOf(board([table("T", "#500", [row(1, 6)])], { 1: open("One") }), "#1").waits, "← #6");
});
caseEnd();

caseBegin("closed-issues", "bin/lib/pm-dashboard/render.js");
test("a closed issue leaves the tables and is listed below by number; a wave of closed ones has no table", () => {
  const tables = [table("T", "#500", [row(1)], [row(2), row(3, 1)], [row("example/other#4")]), table("U", "#600", [row(5)])];
  const issues = { 1: CLOSED, 2: CLOSED, 3: open("Three"), "example/other#4": CLOSED, 5: CLOSED };
  for (const [lang, label] of [[JA, "着手順の更新待ち"], [null, "waiting for a sequence update"]]) {
    const b = board(tables, issues, { lang });
    assert.deepStrictEqual(b.waves.map((w) => [w.n, w.rows.map((r) => r[0])]), [[2, ["#3"]]], "the wave keeps its number");
    const listed = b.below.join("\n");
    assert.ok(listed.toLowerCase().includes(label), listed);
    assert.deepStrictEqual(refsIn(listed).sort(), ["#1", "#2", "#5", "example/other#4"]);
    assert.doesNotMatch(listed, /Finished work/);
  }
});
test("with nothing closed the list is not there, and with everything closed no table is", () => {
  const tables = [table("T", "#500", [row(1)])];
  assert.deepStrictEqual(board(tables, { 1: open("One") }).below, []);
  const b = board(tables, { 1: CLOSED });
  assert.deepStrictEqual([b.waves, refsIn(b.below.join(" "))], [[], ["#1"]]);
});
test("an issue whose state is unreadable keeps its row", () => {
  const b = board([table("T", "#500", [row(1), row(2)])], { 1: { state: null, title: null, status: { kind: "unknown" } }, 2: CLOSED }, { lang: JA });
  assert.strictEqual(rowOf(b, "#1").status, "不明");
  assert.doesNotMatch(rowOf(b, "#1").title, /null|undefined/);
  assert.deepStrictEqual(refsIn(b.below.join(" ")), ["#2"]);
});
caseEnd();

caseBegin("below-the-tables", "bin/lib/pm-dashboard/render.js");
test("the closed issues come first below the tables, then every reason", () => {
  const { below } = board([table("T", "#500", [row(1), row(2)])], { 1: open("One"), 2: CLOSED }, { unreadable: ["forge: timeout", "sessions: a broken state"] });
  const at = (s) => below.findIndex((l) => l.includes(s));
  assert.ok(at("#2") >= 0 && at("#2") < at("forge: timeout") && at("forge: timeout") < at("sessions: a broken state"), below.join("\n"));
});
caseEnd();

caseBegin("outside-text", "bin/lib/pm-dashboard/render.js");
test("pipes, line breaks and control characters from outside add no column and no line", () => {
  const nasty = "a|b\r\n| c | d |\n\u0007\u001b[31me\tf\u0000";
  const clean = draw([table("T", "M", [row(1)])], { 1: open("plain") }, { unreadable: ["reason"] });
  const spots = {
    title: draw([table("T", "M", [row(1)])], { 1: open(nasty) }, { unreadable: ["reason"] }),
    meta: draw([table("T", nasty, [row(1)])], { 1: open("plain") }, { unreadable: ["reason"] }),
    table: draw([table(nasty, undefined, [row(1)])], { 1: open("plain") }, { unreadable: ["reason"] }),
    reason: draw([table("T", "M", [row(1)])], { 1: open("plain") }, { unreadable: [nasty] }),
  };
  for (const [spot, text] of Object.entries(spots)) {
    assert.strictEqual(text.split("\n").length, clean.split("\n").length, `${spot}: ${JSON.stringify(text)}`);
    // eslint-disable-next-line no-control-regex -- control characters are what must be gone
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f]/, spot);
    assert.strictEqual(readBoard(text).waves[0].rows.length, 1, spot);
  }
  assert.match(rowOf(readBoard(spots.title), "#1").title, /^a\\\|b\s+\\\| c \\\| d \\\|/);
});
test("a title is cut at 60 characters, and a cut never opens the cell", () => {
  const exact = "x".repeat(60);
  assert.strictEqual(one(open(exact)).title, exact);
  const long = one(open(`${"y".repeat(60)}END of a long title`)).title;
  assert.ok(long.startsWith("y".repeat(55)) && [...long].length <= 61 && !long.includes("END"), long);
  for (const lead of [57, 58, 59, 60]) {
    const cell = one(open(`${"z".repeat(lead)}|||tail`)).title;
    assert.ok(cell.startsWith("z".repeat(55)) && !cell.includes("tail"), cell);
  }
  assert.doesNotMatch(one(open(`a${"\u{20bb7}".repeat(80)}`)).title, /[\ud800-\udbff](?![\udc00-\udfff])/, "no half character");
});
caseEnd();

caseBegin("other-repository", "bin/lib/pm-dashboard/render.js");
test("an issue of another repository carries its name, one of the PM's own repository does not", () => {
  const tables = [table("T", "#500", [row("example/other#1"), row("Example/Demo#1")])];
  const b = board(tables, { "example/other#1": open("Other one"), 1: open("Own one") });
  assert.deepStrictEqual(b.waves[0].rows.map((r) => [r[0], r[3]]), [["example/other#1", "Other one"], ["#1", "Own one"]]);
});
caseEnd();
