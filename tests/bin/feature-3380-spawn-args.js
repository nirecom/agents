"use strict";
// Tests: bin/lib/session-spawn/args.js
// Tags: TL1, scope:issue-specific, issue-3380, session-spawn, cli, argument-parsing
// lang-check: ignore -- the Japanese arguments are the input under test.
// #3380: the arguments of `wf-spawn`, `pm-spawn` and a typed `/pm-spawn`, judged by what the started session reads:
// firstPrompt(parsed) goes back through the parsers of `/wf-init` and `/pm-init` and must give the same issues, PM
// name and theme. A parse refuses with {ok: false}; anything a session could not read back unchanged is refused.
// TL3 gap: the terminal launchers and a real shell's own quoting (tests/install, manual check).

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const P = require("../lib/pm-state-fixture");

const A = P.load("bin/lib/session-spawn/args.js");
const { parseWfInitArgs } = P.load("hooks/lib/parse-closes-issues.js");
const { parsePmInitArgs } = P.load("hooks/lib/session-name.js");

const accepted = (parsed) => { assert.ok(parsed && parsed.ok !== false, `refused: ${JSON.stringify(parsed)}`); return parsed; };
const refused = (parsed) => assert.strictEqual(parsed && parsed.ok, false, `accepted: ${JSON.stringify(parsed)}`);
function after(command, prompt) {
  assert.strictEqual(typeof prompt, "string");
  assert.ok(prompt.startsWith(`/${command} `), prompt);
  assert.ok(!/[\r\n]/.test(prompt), "the first prompt has more than one line");
  return prompt.slice(command.length + 2);
}
const wfReads = (parsed) => parseWfInitArgs(after("wf-init", A.firstPrompt(accepted(parsed))));
const pmReads = (parsed) => parsePmInitArgs(after("pm-init", A.firstPrompt(accepted(parsed))));
const n = (number, repo) => (repo ? { number, repo } : { number });
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v), "utf8").toString("base64");

caseBegin("spawn-args-wf", "bin/lib/session-spawn/args.js");
for (const [argv, refs, local] of [
  [["3380"], [n(3380)], false],
  [["#3380"], [n(3380)], false],
  [["owner/repo#7"], [n(7, "owner/repo")], false],
  [["12", "#13", "owner/repo#14"], [n(12), n(13), n(14, "owner/repo")], false],
  [["--local-llm", "3380"], [n(3380)], true],
]) {
  test(`wf ${JSON.stringify(argv)} is read back by /wf-init`, () => {
    const parsed = A.parseWf(argv);
    assert.deepStrictEqual(wfReads(parsed), refs);
    assert.strictEqual(parsed.localLlm, local);
  });
}
for (const argv of [[], ["--local-llm"], ["abc"], ["12", "abc"], ["#3.2"], ["0"], ["#007"], ["--no-such-option", "12"], [""]]) {
  test(`wf ${JSON.stringify(argv)} is refused: every word must be an issue`, () => refused(A.parseWf(argv)));
}
caseEnd();

caseBegin("spawn-args-pm-terminal", "bin/lib/session-spawn/args.js");
for (const [argv, want] of [
  [["ops"], { name: "ops", refs: [], objective: null }],
  [["ops", "12"], { name: "ops", refs: [n(12)], objective: null }],
  [["ops", "12", "#13", "owner/repo#14", "tidy", "up"], { name: "ops", refs: [n(12), n(13), n(14, "owner/repo")], objective: "tidy up" }],
  [["ops", "12", ":", "2026", "roadmap"], { name: "ops", refs: [n(12)], objective: "2026 roadmap" }],
  [["ops", ":", "2026"], { name: "ops", refs: [], objective: "2026" }],
  [["ops", "tidy", "#5", "later"], { name: "ops", refs: [], objective: "tidy #5 later" }],
  [["ops", "tidy", ":", "12"], { name: "ops", refs: [], objective: "tidy : 12" }],
  [["ops", "007"], { name: "ops", refs: [], objective: "007" }],
  [["ops", "1.10"], { name: "ops", refs: [], objective: "1.10" }],
  [["ops", "調査 & 報告  \"引用\" 'q' $(x) `y` %PATH% !^ \\"], { name: "ops", refs: [], objective: "調査 & 報告  \"引用\" 'q' $(x) `y` %PATH% !^ \\" }],
]) {
  test(`pm ${JSON.stringify(argv)} is read back by /pm-init`, () => assert.deepStrictEqual(pmReads(A.parsePmTerminal(argv)), want));
}
test("--local-llm counts only before the name; after it, it is a word of the theme", () => {
  assert.strictEqual(accepted(A.parsePmTerminal(["--local-llm", "ops"])).localLlm, true);
  const later = A.parsePmTerminal(["ops", "--local-llm", "tuning"]);
  assert.deepStrictEqual(pmReads(later), { name: "ops", refs: [], objective: "--local-llm tuning" });
  assert.strictEqual(later.localLlm, false);
});
for (const [label, argv] of [
  ["no name", []],
  ["no name after the option", ["--local-llm"]],
  ["an issue where the name belongs", ["#12"]],
  ["a name with a character outside the PM name rule", ["ops_team"]],
  ["a name of 41 characters", ["a".repeat(41)]],
  ["a theme that starts with #N", ["ops", ":", "#5", "later"]],
  ["a theme that starts with owner/repo#N", ["ops", ":", "owner/repo#5 later"]],
  ["a theme with a line feed", ["ops", "one\ntwo"]],
  ["a theme with a carriage return", ["ops", "one\rtwo"]],
]) {
  test(`pm refused: ${label}`, () => refused(A.parsePmTerminal(argv)));
}
caseEnd();

caseBegin("spawn-args-pm-typed", "bin/lib/session-spawn/args.js");
for (const [text, want, local] of [
  ["ops", { name: "ops", refs: [], objective: null }, false],
  ["ops #12 tidy up", { name: "ops", refs: [n(12)], objective: "tidy up" }, false],
  ["ops 12 tidy up", { name: "ops", refs: [], objective: "12 tidy up" }, false],
  ["ops 調査 & \"報告\" $(x) `y`", { name: "ops", refs: [], objective: "調査 & \"報告\" $(x) `y`" }, false],
  ["--local-llm ops #12", { name: "ops", refs: [n(12)], objective: null }, true],
]) {
  test(`typed ${JSON.stringify(text)}: a bare number is completed only in the terminal`, () => {
    const parsed = A.parsePmText(text);
    assert.deepStrictEqual(pmReads(parsed), want);
    assert.strictEqual(parsed.localLlm, local);
  });
}
for (const text of ["", "   ", "#12", "ops_team", "ops one\ntwo", "ops #12\ntwo"]) {
  test(`typed ${JSON.stringify(text)} is refused`, () => refused(A.parsePmText(text)));
}
caseEnd();

caseBegin("spawn-args-argv-b64", "bin/lib/session-spawn/args.js");
test("--argv-b64 gives the same first prompt as the arguments it holds, Japanese and quotes included", () => {
  const pm = ["ops", "12", ":", "2026 年 \"計画\" & 'x'"];
  assert.strictEqual(A.firstPrompt(accepted(A.parsePmTerminal(["--argv-b64", b64(pm)]))), A.firstPrompt(accepted(A.parsePmTerminal(pm))));
  const wf = A.parseWf(["--argv-b64", b64(["--local-llm", "3380"])]);
  assert.deepStrictEqual(wfReads(wf), [n(3380)]);
  assert.strictEqual(wf.localLlm, true);
});
test("the decoded arguments pass the same checks", () => {
  refused(A.parsePmTerminal(["--argv-b64", b64(["ops", "one\ntwo"])]));
  refused(A.parseWf(["--argv-b64", b64(["abc"])]));
  refused(A.parseWf(["--argv-b64", b64([])]));
});
for (const [label, rest] of [
  ["no value", []],
  ["not base64", ["%%%"]],
  ["not JSON", [b64("{oops")]],
  ["an object", [b64({ a: 1 })]],
  ["a string", [b64("\"3380\"")]],
  ["an element that is no string", [b64([3380])]],
]) {
  test(`--argv-b64 refused: ${label}`, () => {
    refused(A.parseWf(["--argv-b64", ...rest]));
    refused(A.parsePmTerminal(["--argv-b64", ...rest]));
  });
}
caseEnd();
