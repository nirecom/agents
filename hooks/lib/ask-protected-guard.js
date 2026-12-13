"use strict";
// hooks/lib/ask-protected-guard.js — may a PreToolUse hook approve / allow this call? (#3262)
// A hook's approve or allow skips the permissions.ask prompt, so a call that carries an ask-protected
// sentinel (hooks/lib/sentinel-patterns/ask-protected.js) is never permitted unless the caller names a
// declared release that applies. Input that is not a plain object is refused: with nothing to inspect,
// the hook cannot know the call is safe to approve.

const { commandTextsOf, askProtectedNamesIn, releaseApplies } = require("./sentinel-patterns/ask-protected");

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// permits(input, { release }) -> boolean. input is the PreToolUse payload ({tool_name, tool_input, ...}).
function permits(input, opts) {
  if (!isPlainObject(input)) return false;
  const toolName = input.tool_name;
  const toolInput = input.tool_input;
  const carries = commandTextsOf(toolName, toolInput).some((t) => askProtectedNamesIn(t).length > 0);
  if (!carries) return true;
  const release = opts && typeof opts.release === "string" ? opts.release : null;
  return release !== null && releaseApplies(release, toolName, toolInput);
}

module.exports = { permits };
