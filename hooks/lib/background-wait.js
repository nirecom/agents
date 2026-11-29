"use strict";
// hooks/lib/background-wait.js — backgroundWaitOf(entries): did the turn end while a background task
// it launched has not reported back? A launch is a user entry whose top-level toolUseResult is async
// (isAsync / status async_launched) or carries a backgroundTaskId; a completion is a <task-notification>
// in a queue-operation, a queued_command attachment or an origin task-notification user entry.
// They pair by tool-use-id only; assistant text is never read. Direction-independent (#2995 reuses it).

const BLOCK_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const TOOL_USE_ID_RE = /<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/;

const isObj = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);

function isLaunch(r) {
  if (!isObj(r)) return false;
  return r.isAsync === true || r.status === "async_launched" || (typeof r.backgroundTaskId === "string" && r.backgroundTaskId !== "");
}

function toolUseIdOf(e) {
  const c = e.message && e.message.content;
  if (!Array.isArray(c)) return null;
  const item = c.find((it) => it && it.type === "tool_result");
  return item && typeof item.tool_use_id === "string" && item.tool_use_id ? item.tool_use_id : null;
}

function textsOf(content) {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((it) => it && it.type === "text" && typeof it.text === "string").map((it) => it.text);
}

// The string fields of a notification-shaped entry; any other entry yields none.
function notificationTexts(e) {
  if (e.type === "queue-operation") return typeof e.content === "string" ? [e.content] : [];
  if (e.type === "attachment" && isObj(e.attachment) && e.attachment.type === "queued_command") {
    return [e.attachment.prompt, e.attachment.content].filter((s) => typeof s === "string");
  }
  if (e.type === "user" && isObj(e.origin) && e.origin.kind === "task-notification") return textsOf(e.message && e.message.content);
  return [];
}

// backgroundWaitOf(entries) -> {state: "waiting" | "none" | "undecidable", pending: [tool-use-id]}.
function backgroundWaitOf(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return { state: "undecidable", pending: [] };
  const launched = [];
  const reported = new Set();
  let unmatchable = false;
  for (const e of entries) {
    if (!isObj(e)) continue;
    if (e.type === "user" && isLaunch(e.toolUseResult)) {
      const id = toolUseIdOf(e);
      if (id) { if (!launched.includes(id)) launched.push(id); } else unmatchable = true;
    }
    for (const text of notificationTexts(e)) {
      for (const m of text.matchAll(BLOCK_RE)) {
        const id = TOOL_USE_ID_RE.exec(m[1]);
        if (id) reported.add(id[1]); else unmatchable = true;
      }
    }
  }
  if (unmatchable) return { state: "undecidable", pending: [] };
  const pending = launched.filter((id) => !reported.has(id));
  return { state: pending.length > 0 ? "waiting" : "none", pending };
}

module.exports = { backgroundWaitOf };
