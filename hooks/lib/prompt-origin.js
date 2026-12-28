"use strict";
// hooks/lib/prompt-origin.js — who a UserPromptSubmit prompt came from (#3329). Claude Code raises the
// same event for messages of other sessions and for task notifications, which are not the user's words.

const { stripLeadingWrappers, typedWords } = require("./leading-wrapper");

const NON_USER_RE = /^(?:Another Claude session sent a message:\s*)?<cross-session-message[\s>]|^<task-notification[\s>]/;
const DEFERRED_RE = /^Answering your earlier (?:question "|questions:)/;

// classifyPrompt(prompt) -> "user" | "non-user" | "unreadable" (a leading tag that cannot be read past).
// Wrapper text never decides the origin: typedWords() withholds it, and the prompt stays "user".
function classifyPrompt(prompt) {
  if (!stripLeadingWrappers(prompt).ok) return "unreadable";
  return NON_USER_RE.test(typedWords(prompt)) ? "non-user" : "user";
}

// isDeferredAnswer(prompt): the user answered a dialog after it had been closed.
function isDeferredAnswer(prompt) {
  return DEFERRED_RE.test(typedWords(prompt));
}

module.exports = { classifyPrompt, isDeferredAnswer };
