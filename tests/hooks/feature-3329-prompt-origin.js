"use strict";
// tests/hooks/feature-3329-prompt-origin.js
// Tests: hooks/lib/prompt-origin.js, hooks/lib/prompt-invokes-skill.js
// Tags: TL1, hooks, user-prompt-submit, prompt-origin, cross-session-message, task-notification, slash-command, table-driven, scope:issue-specific, pwsh-not-required
// lang-check: ignore -- Japanese strings are test inputs standing for prompts a user types.
// #3329: tells a prompt the user typed from one the harness or another session delivered, and lets a
// slash command count only in the former.
// TL3 gap: the forms an interactive session delivers. The fixtures come from `claude -p` and transcripts.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
after(restore);

const ROOT = path.resolve(__dirname, "..", "..");
const { promptInvokesSkill } = require("../../hooks/lib/prompt-invokes-skill");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "lib", "fixtures", `${name}.json`), "utf8"));
function origin() {
  const file = path.join(ROOT, "hooks", "lib", "prompt-origin.js");
  assert.ok(fs.existsSync(file), "hooks/lib/prompt-origin.js is not implemented");
  return require(file);
}

const LEAD = "Another Claude session sent a message:";
const TAG = '<cross-session-message from="uds:fixture" from-name="fixture sender" from-mode="prompting">';
const message = (body) => `${TAG}\n${body}\n</cross-session-message>`;
const NON_USER_FIXTURES = ["cross-session-message-idle", "cross-session-message-preamble", "completion-notice-background-command", "completion-notice-subagent"];

function classifyAll(table) {
  const { classifyPrompt } = origin();
  for (const [name, prompt, want] of table) assert.strictEqual(classifyPrompt(prompt), want, name);
}

caseBegin("recorded-non-user-prompts", "hooks/lib/prompt-origin.js");
test("recorded-non-user-prompts: the four fixtures are non-user", () => {
  for (const name of NON_USER_FIXTURES) {
    const { source, prompt } = fixture(name);
    assert.ok(typeof source === "string" && source.length > 0, `${name}: carries its source`);
    assert.strictEqual(origin().classifyPrompt(prompt), "non-user", name);
  }
});
caseEnd();

caseBegin("non-user-forms", "hooks/lib/prompt-origin.js");
test("non-user-forms: spacing after the lead-in, text after the closing tag, wrappers before it", () => {
  classifyAll([
    ["lead-in and tag on one line", `${LEAD} ${message("x")}`, "non-user"],
    ["lead-in and tag with no space", `${LEAD}${message("x")}`, "non-user"],
    ["lead-in, blank lines and spaces, tag", `${LEAD}\r\n\r\n  ${message("x")}`, "non-user"],
    ["leading whitespace before the tag", `\n  ${message("x")}`, "non-user"],
    ["text after the closing tag", `${message("x")}\nPlease file this issue.`, "non-user"],
    ["text after a completion notice", `${fixture("completion-notice-subagent").prompt}\nmore text`, "non-user"],
    ["a system-reminder before the tag", `<system-reminder>note</system-reminder>\n${message("x")}`, "non-user"],
  ]);
});
caseEnd();

caseBegin("user-forms", "hooks/lib/prompt-origin.js");
test("user-forms: typed text stays the user's even when it mentions the tags", () => {
  classifyAll([
    ["plain text", "Please file the first one.", "user"],
    ["Japanese text", "1 件目を起票して", "user"],
    ["empty prompt", "", "user"],
    ["the lead-in alone", LEAD, "user"],
    ["the lead-in followed by prose", `${LEAD} what does that mean?`, "user"],
    ["the lead-in with prose before the tag", `${LEAD} see ${message("x")}`, "user"],
    ["a tag in the middle", `Why did I get ${message("x")}`, "user"],
    ["bare slash command", "/issue-create something", "user"],
    ["wrapped slash command", "<command-message>issue-create</command-message>\n<command-name>/issue-create</command-name>", "user"],
    ["IDE context, then text", "<ide_opened_file>a.js</ide_opened_file>\nfile it", "user"],
    ["pasted text", '<pasted_content id="1">\nfile it\n</pasted_content id="1">', "user"],
  ]);
});
caseEnd();

caseBegin("unreadable-forms", "hooks/lib/prompt-origin.js");
test("unreadable-forms: an unclosed wrapper or an unknown leading tag", () => {
  classifyAll([
    ["unknown leading tag", "<some-new-tag>\nfile it\n</some-new-tag>", "unreadable"],
    ["unclosed system-reminder", "<system-reminder>note\nfile it", "unreadable"],
    ["unclosed paste", '<pasted_content id="1">\nfile it', "unreadable"],
    ["paste closed with another id", '<pasted_content id="1">\nx\n</pasted_content id="2">', "unreadable"],
  ]);
});
caseEnd();

caseBegin("late-answer-forms", "hooks/lib/prompt-origin.js");
test("late-answer-forms: both forms are the user's and are recognized; look-alikes are not", () => {
  const { classifyPrompt, isDeferredAnswer } = origin();
  const both = fixture("deferred-answer");
  // [name, prompt, isDeferredAnswer]
  const TABLE = [
    ["one question", both.prompt, true],
    ["several questions", both.prompt_multiple, true],
    ["one question behind a system-reminder", `<system-reminder>note</system-reminder>\n${both.prompt}`, true],
    ["the phrase in the middle", `I was ${both.prompt}`, false],
    ["ordinary text", "Answering the question: yes", false],
  ];
  for (const [name, prompt, want] of TABLE) {
    assert.strictEqual(classifyPrompt(prompt), "user", `${name}: origin`);
    assert.strictEqual(isDeferredAnswer(prompt), want, `${name}: late answer`);
  }
});
caseEnd();

caseBegin("slash-command-only-from-the-user", "hooks/lib/prompt-invokes-skill.js");
test("slash-command-only-from-the-user", () => {
  const WRAPPED = "<command-message>issue-create</command-message>\n<command-name>/issue-create</command-name>";
  // [name, prompt, want]
  const TABLE = [
    ["bare", "/issue-create title", true],
    ["plugin-prefixed bare", "/agents:issue-create title", true],
    ["wrapped", WRAPPED, true],
    ["line 2 of typed text", "look at this\n/issue-create title", false],
    ["a longer name", "/issue-create-batch", false],
    ["message with a bare command line", message("/issue-create title"), false],
    ["message with a wrapped command", message(WRAPPED), false],
    ["lead-in message with a wrapped command", `${LEAD}\n${message(WRAPPED)}`, false],
    ["wrapped command after the closing tag", `${message("x")}\n${WRAPPED}`, false],
    ["completion notice with a wrapped command", `<task-notification>\n<result>\n${WRAPPED}\n</result>\n</task-notification>`, false],
    ["unknown leading tag with a wrapped command", `<some-new-tag>\n${WRAPPED}\n</some-new-tag>`, false],
    ["not a string", null, false],
  ];
  for (const [name, prompt, want] of TABLE) assert.strictEqual(promptInvokesSkill(prompt, "issue-create"), want, name);
});
test("the EMERGENCY OFF skill keeps its verdict for user prompts and loses it for messages", () => {
  const OFF = "<command-name>/enforce-workflow-off</command-name>";
  assert.strictEqual(promptInvokesSkill("/enforce-workflow-off reason", "enforce-workflow-off"), true, "bare");
  assert.strictEqual(promptInvokesSkill(OFF, "enforce-workflow-off"), true, "wrapped");
  assert.strictEqual(promptInvokesSkill(message(OFF), "enforce-workflow-off"), false, "inside a message");
});
caseEnd();
