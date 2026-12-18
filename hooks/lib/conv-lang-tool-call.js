"use strict";
// The CONV_LANG wrapper for PostToolUse additionalContext (#3280): on a main-session PostToolUse the periodic
// reinject, UserPromptSubmit and the correction carry the directive, so the wrapper adds none. Every input the
// reinject never reaches (subagent, no tool_use_id, malformed session_id, other events) gets it every time.
// Block reasons use withConvLang in conv-lang.js, which always prefixes.
const { getConvLangInjection } = require("./conv-lang");
const { isMainToolCall } = require("./subagent-detect");

// A ledger load or judgment failure on a main PostToolUse still leaves the directive to the reinject.
function reinjectOwnsDirective(input) {
  if (!isMainToolCall(input)) return false;
  try { return require("./directive-ledger").tracksToolCall(input); } catch (_e) { return true; }
}

function withConvLangForToolCall(text, input) {
  const inj = getConvLangInjection();
  if (!inj || reinjectOwnsDirective(input)) return text;
  return `${inj}\n${text}`;
}

module.exports = { withConvLangForToolCall };
