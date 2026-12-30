"use strict";
// hooks/lib/background-wait.js — backgroundWaitOf(entries): did the turn end while a background task
// it launched has not reported back? A launch is a user entry whose top-level toolUseResult is async
// (isAsync / status async_launched) or carries a backgroundTaskId; a completion is a <task-notification>
// in a queue-operation, a queued_command attachment or an origin task-notification user entry.
// They pair by tool-use-id only; assistant text is never read. Direction-independent (#2995 reuses it).
// openBackgroundTasks(entries): which background tasks of any turn are still open (#2935, below);
// openAgentLaunches(entries): the same for agents, with their type and launch time (#3382).

const BLOCK_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const TOOL_USE_ID_RE = /<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/;
const TASK_ID_RE = /<task-id>\s*([^<\s]+)\s*<\/task-id>/;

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

const contentItems = (e) => (e.message && Array.isArray(e.message.content) ? e.message.content.filter(isObj) : []);

// openLaunches(entries) -> [{id, agent, at}] of the background tasks that have not finished, whichever turn
// launched them; agent is the subagent_type of an Agent call, at the launch time.
// Finished: a notification names its tool-use-id or its task id, or TaskStop stopped it.
function openLaunches(entries) {
  const launched = new Map();
  const stopCalls = new Map();
  const agents = new Map();
  const finished = new Set();
  for (const e of Array.isArray(entries) ? entries.filter(isObj) : []) {
    for (const it of contentItems(e)) {
      if (it.type === "tool_use" && isObj(it.input) && it.input.subagent_type) agents.set(it.id, it.input.subagent_type);
      if (it.type === "tool_use" && it.name === "TaskStop" && isObj(it.input)) stopCalls.set(it.id, it.input.task_id);
      if (it.type === "tool_result" && it.is_error !== true && stopCalls.has(it.tool_use_id)) finished.add(stopCalls.get(it.tool_use_id));
    }
    if (e.type === "user" && isLaunch(e.toolUseResult)) {
      const id = toolUseIdOf(e);
      const taskId = e.toolUseResult.agentId || e.toolUseResult.backgroundTaskId;
      if (id) launched.set(id, { id, taskId, agent: agents.get(id), at: Date.parse(e.timestamp) });
    }
    for (const text of notificationTexts(e)) {
      for (const m of text.matchAll(BLOCK_RE)) {
        for (const re of [TOOL_USE_ID_RE, TASK_ID_RE]) finished.add((re.exec(m[1]) || [])[1]);
      }
    }
  }
  return [...launched.values()].filter(({ id, taskId }) => !finished.has(id) && !(taskId && finished.has(taskId)));
}

const openBackgroundTasks = (entries) => openLaunches(entries).map((l) => l.id);
const openAgentLaunches = (entries) => openLaunches(entries).filter((l) => l.agent);

module.exports = { backgroundWaitOf, openBackgroundTasks, openAgentLaunches };
