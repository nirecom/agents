"use strict";
// Transcript rows of the #3326 tests, in the shapes Claude Code 2.1.358 writes. No case markers.
// Used by tests/hooks/feature-3326-session-title.js and tests/bin/feature-2576-from-handoff/rename-title.js.
const RENAME_TOOL = "mcp__claude-vscode__renameSession";
let seq = 0;

const titleRow = (sid, name) => ({ type: "custom-title", customTitle: name, sessionId: sid });

// toolUse(input, id) -> the content block shared by the assistant record and its api-request-blob mirror.
const toolUse = (input, id, name = RENAME_TOOL) => ({ type: "tool_use", id, name, input });

// renameRows(sid, name, o) -> the rows of one renameSession run. o: asked (false), at (ms of the result),
// error, pending (no result), sidechain, blob ("mirror" adds one, "only" drops the assistant record),
// title ("before" | "after" | "none": where the custom-title row goes), input (replaces the tool input),
// useAt (ms of the tool_use, at by default), tool (another tool name).
function renameRows(sid, name, o) {
  const id = o.id || `toolu_3326_${++seq}`;
  const use = toolUse(o.input || { name, isAskedFor: o.asked === undefined ? false : o.asked }, id, o.tool);
  const at = new Date(o.useAt || o.at).toISOString();
  const side = o.sidechain ? { isSidechain: true } : { isSidechain: false };
  const place = o.title || "before";
  const rows = [];
  if (place === "before") rows.push(titleRow(sid, name));
  if (o.blob !== "only") rows.push({ type: "assistant", ...side, sessionId: sid, timestamp: at, message: { role: "assistant", content: [use] } });
  if (o.blob) rows.push({ type: "api-request-blob", sessionId: sid, message: { role: "assistant", content: [use] }, messages: [{ role: "assistant", content: [use] }] });
  if (!o.pending) rows.push(resultRow(sid, id, o.at, o));
  if (place === "after") rows.push(titleRow(sid, name));
  return rows;
}

function resultRow(sid, id, atMs, o = {}) {
  const block = { type: "tool_result", tool_use_id: id, content: o.error ? "rename failed" : "Session renamed." };
  if (o.error) block.is_error = true;
  return { type: "user", isSidechain: Boolean(o.sidechain), sessionId: sid, timestamp: new Date(atMs).toISOString(), message: { role: "user", content: [block] } };
}

// typedRenameRows(sid, name, at) -> a typed /rename: the command's user record, then the title row.
function typedRenameRows(sid, name, at) {
  const content = `<command-name>/rename</command-name>\n<command-message>rename</command-message>\n<command-args>${name}</command-args>`;
  return [{ type: "user", isSidechain: false, sessionId: sid, timestamp: new Date(at).toISOString(), message: { role: "user", content } }, titleRow(sid, name)];
}

const clearOriginRow = (sid, old) => ({ type: "derived-from", v: 1, sessionId: sid, sessions: [{ type: "claude_code_session", id: old, via: "clear" }] });

const text = (rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join("");

module.exports = { RENAME_TOOL, titleRow, renameRows, resultRow, typedRenameRows, clearOriginRow, text };
