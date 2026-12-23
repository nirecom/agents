"use strict";
// hooks/lib/presentation-turn/echo-rejection.js — did the user reject the approval dialog of a member's
// echo (#2935)? Only the wording Claude Code writes for a user's own rejection counts: a hook denial, a
// permission rule or an unreadable result does not, so a refusal that repeats by itself never loops.

const { sentinelOf } = require("../presentation-members");

const USER_REJECTION = ["The user doesn't want to proceed with this tool use", "Denied by user"];
// The refusal confirm-checkpoint.js gives a second echo of an already opened dialog.
const OWN_REFUSAL = "denied (dialog-reached)";

const itemsOf = (e) => {
  const c = e && e.message && e.message.content;
  return Array.isArray(c) ? c.filter(Boolean) : [];
};

function textOf(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((it) => (it && it.text) || "").join("\n") : "";
}

// userRejectedEcho(entries, member) -> whether the last approval echo ended in the user's rejection.
function userRejectedEcho(entries, member) {
  const items = entries.flatMap(itemsOf);
  const head = `echo "<<WORKFLOW_${sentinelOf(member)}:`;
  const isEcho = (it) => it.type === "tool_use" && it.name === "Bash" && String((it.input || {}).command).trim().startsWith(head);
  for (const echo of items.filter(isEcho).reverse()) {
    const result = items.findLast((it) => it.type === "tool_result" && it.tool_use_id === echo.id);
    if (!result || result.is_error !== true) return false;
    const text = textOf(result.content);
    if (!text.includes(OWN_REFUSAL)) return USER_REJECTION.some((s) => text.startsWith(s));
  }
  return false;
}

module.exports = { userRejectedEcho };
