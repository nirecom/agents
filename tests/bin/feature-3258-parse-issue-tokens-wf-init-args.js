"use strict";
// tests/bin/feature-3258-parse-issue-tokens-wf-init-args.js
// Tests: bin/parse-issue-tokens, hooks/lib/parse-closes-issues.js, bin/workflow/lib/workflow-init/phases/detect-issues.js
// Tags: TL2, scope:issue-specific, issue-3258, wf-init-args, issue-tokens, parse
// #3258: `bin/parse-issue-tokens --wf-init-args <args...>` reads /wf-init args with parseWfInitArgs
// (bare N accepted when every word is an issue word); without the flag the CLI keeps parseIssueTokens.
// The CLI answer must equal the lib answer: both run one implementation.

// TL3 gap: a real `/wf-init 12` typed in the host and delivered through UserPromptSubmit is not
// exercised; only the CLI and lib it reaches are. Closest-to-action mitigation: WORKFLOW_USER_VERIFIED.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
after(() => restore());
const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "parse-issue-tokens");
const LIB = () => require(path.join(ROOT, "hooks", "lib", "parse-closes-issues.js"));
const show = (v) => JSON.stringify(v);

// runCli(argv) -> trimmed stdout of the real CLI; a non-zero exit fails the case.
function runCli(argv) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `status=${r.status} err=${r.stderr}`);
  return (r.stdout || "").trim();
}
function libAnswer(text) {
  const fn = LIB().parseWfInitArgs;
  assert.strictEqual(typeof fn, "function", "parseWfInitArgs is not exported as a function");
  return show(fn(text));
}

// [label, args text, expected refs] — the same rows as the lib table in tests/hooks/feat-parse-issue-tokens-lib.js.
const TABLE = [
  ["bare N", "1234", [{ number: 1234 }]],
  ["#N", "#1234", [{ number: 1234 }]],
  ["repo#N", "repo#5", [{ number: 5, repo: "repo" }]],
  ["owner/repo#N", "o/r#7", [{ number: 7, repo: "o/r" }]],
  ["two bare N keep order", "12 34", [{ number: 12 }, { number: 34 }]],
  ["bare N then #N", "12 #34", [{ number: 12 }, { number: 34 }]],
  ["comma-separated bare N and #N", "12, #34", [{ number: 12 }, { number: 34 }]],
  ["bare N then prose is free text", "1234 \u{3092}\u{76f4}\u{3059}", []],
  ["#N then prose keeps the #N", "#12 \u{3092}\u{76f4}\u{3059}", [{ number: 12 }]],
  ["prose with bare N and #N keeps only the #N", "fix 3127 and #12", [{ number: 12 }]],
  ["leading zero", "012", []],
  ["zero", "0", []],
  ["whitespace only", "   ", []],
];

caseBegin("cli-wf-init-args-matches-lib", "bin/parse-issue-tokens");
for (const [label, text, want] of TABLE) {
  test(`--wf-init-args ${label} (${show(text)}) -> ${show(want)} and equals the lib`, () => {
    const got = runCli(["--wf-init-args", text]);
    assert.strictEqual(got, show(want), label);
    assert.strictEqual(got, libAnswer(text), `${label}: CLI and lib disagree`);
  });
}
caseEnd();

caseBegin("cli-wf-init-args-joins-argv-words", "bin/parse-issue-tokens");
for (const [label, argv, want] of [
  ["one token per argv (the driver form)", ["15", "#16"], [{ number: 15 }, { number: 16 }]],
  ["an argv with surrounding spaces", [" 15 "], [{ number: 15 }]],
  ["a prose word among the argv", ["15", "words"], []],
  ["no argument after the flag", [], []],
]) {
  test(`--wf-init-args ${label} -> ${show(want)}`, () => {
    assert.strictEqual(runCli(["--wf-init-args", ...argv]), show(want), label);
  });
}
caseEnd();

caseBegin("cli-default-keeps-free-text-reading", "bin/parse-issue-tokens");
for (const [label, argv, want] of [
  ["bare N without the flag", ["1234"], []],
  ["#N without the flag", ["#12"], [{ number: 12 }]],
  ["bare N then #N without the flag", ["1234", "#5"], [{ number: 5 }]],
  ["the flag not first is a plain word", ["#5", "--wf-init-args", "7"], [{ number: 5 }]],
]) {
  test(`default ${label} -> ${show(want)}`, () => assert.strictEqual(runCli(argv), show(want), label));
}
caseEnd();

caseBegin("lib-exports-parse-wf-init-args", "hooks/lib/parse-closes-issues.js");
test("parseWfInitArgs is exported and agrees with the table", () => {
  for (const [label, text, want] of TABLE) assert.strictEqual(libAnswer(text), show(want), label);
});
caseEnd();

// detect-issues runs the real CLI with the driver's argv tokens; no gh call is made in this phase.
caseBegin("detect-issues-reads-wf-init-args", "bin/workflow/lib/workflow-init/phases/detect-issues.js");
for (const [label, tokens, wantIssues, wantRepoMap] of [
  ["bare N", ["1234"], [1234], {}],
  ["#N is parity with bare N", ["#1234"], [1234], {}],
  ["two bare N", ["12", "34"], [12, 34], {}],
  ["#N then bare N", ["#12", "34"], [12, 34], {}],
  ["owner/repo#N fills repo_map", ["o/r#7"], [7], { 0: "o/r" }],
  ["free text with a decimal", ["bash", "3.2"], [], {}],
  ["bare N then prose", ["12", "fix", "it"], [], {}],
  ["empty token list", [], [], {}],
  ["no tokens at all", undefined, [], {}],
]) {
  test(`detectIssues ${label} (${show(tokens)}) -> issues ${show(wantIssues)}`, () => {
    const { detectIssues } = require(path.join(ROOT, "bin", "workflow", "lib", "workflow-init", "phases", "detect-issues.js"));
    const state = { issues: ["stale"], repo_map: { 9: "stale" } };
    assert.deepStrictEqual(detectIssues(state, tokens), { done: false }, label);
    assert.deepStrictEqual(state.issues, wantIssues, `${label}: issues`);
    assert.deepStrictEqual(state.repo_map, wantRepoMap, `${label}: repo_map`);
  });
}
caseEnd();
