"use strict";
// The CONV_LANG wrapper for PostToolUse additionalContext (#3280 change 3): several hooks answer one tool
// call, so the directive is prefixed at most once per tool_use_id, and not at all on a call the periodic
// reinject will carry. Every case the ledger cannot judge keeps the prefix (fail-open toward the directive).
// Block reasons use withConvLang in conv-lang.js, which always prefixes.
const { getConvLangInjection } = require("./conv-lang");
const { isSubagentCall } = require("./subagent-detect");

function needsLedger(input) {
  if (!input || typeof input !== "object") return false;
  if (input.hook_event_name !== "PostToolUse") return false;
  if (typeof input.session_id !== "string" || !input.session_id) return false;
  if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return false;
  return !isSubagentCall(input);
}

function withConvLangForToolCall(text, input) {
  const inj = getConvLangInjection();
  if (!inj) return text;
  let prefix = null;
  if (needsLedger(input)) {
    try { prefix = require("./directive-ledger").claimPrefix(input); } catch (_e) { prefix = null; }
  }
  return prefix === false ? text : `${inj}\n${text}`;
}

module.exports = { withConvLangForToolCall };
