"use strict";
// Tests: hooks/lib/plan-link-turn-check.js
// Tags: TL1, hooks, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: parseLines is the one reading of the plan and PR lines a reply shows. A row with no entry is a
// near miss that must not count as a line. Which version a line names: feature-2935-approval-line.js, -stop-line.js.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const { parseLines } = require("../../hooks/lib/plan-link-turn-check");

const SHA = "a1".repeat(20);
const BLOB = `https://example.invalid/o/r/blob/${SHA}/s-detail.md`;
const PR = "https://example.invalid/o/r/pull/7";
const plan = (o) => Object.assign({ member: "detail", url: BLOB, commit: SHA, rel: "s-detail.md", path: null }, o);
const pr = (o) => Object.assign({ member: parseLines(`pr: ${PR} (#7 abcdef0)`)[0].member, url: PR, number: 7, sha7: "abcdef0" }, o);

const TABLE = [
  ["a commit blob URL", `detail: ${BLOB}`, [plan()]],
  ["a commit blob URL and its path", `detail: ${BLOB} (\`C:/plans/session-detail.md\`)`, [plan({ path: "C:/plans/session-detail.md" })]],
  ["a branch blob URL names no commit", "detail: https://example.invalid/o/r/blob/main/s-detail.md",
    [plan({ url: "https://example.invalid/o/r/blob/main/s-detail.md", commit: null, rel: null })]],
  ["a path with the reason for no URL", "detail: `C:\\p\\s-detail.md` (no URL: plan-sync-off)",
    [{ member: "detail", url: null, commit: null, rel: "s-detail.md", path: "C:\\p\\s-detail.md", reason: "plan-sync-off" }]],
  ["a path without the reason", "detail: `C:/plans/session-detail.md`", []],
  ["a path with another note", "detail: `C:/plans/session-detail.md` (unavailable: plan-sync-off)", []],
  ["an unknown label", `design: ${BLOB}`, []],
  ["a line inside a sentence", `See detail: ${BLOB}`, []],
  ["the PR line", `pr: ${PR} (#7 abcdef0)`, [pr()]],
  ["a PR sha in upper case", `pr: ${PR} (#7 ABCDEF0)`, []],
  ["a PR sha of 8 digits", `pr: ${PR} (#7 abcdef01)`, []],
  ["a PR number without #", `pr: ${PR} (7 abcdef0)`, []],
  ["a PR URL alone", `pr: ${PR}`, []],
  ["a line in a code fence", `\`\`\`\ndetail: ${BLOB}\n\`\`\``, []],
  ["a line after a closed fence", `~~~\nx\n~~~\ndetail: ${BLOB}`, [plan()]],
  ["two lines in their order, CRLF", `detail: ${BLOB}\r\npr: ${PR} (#7 abcdef0)\r\n`, [plan(), pr()]],
  ["no text", null, []],
];

caseBegin("parse-lines-table", "hooks/lib/plan-link-turn-check.js");
for (const [name, text, want] of TABLE) test(`parseLines: ${name}`, () => assert.deepStrictEqual(parseLines(text), want));
caseEnd();
