"use strict";
// Whether this session can rename itself with mcp__claude-vscode__renameSession (#3326): the VS Code extension runs it
// and a person attends it. The entrypoint alone also holds for a `claude -p` started from VS Code, hence ATTENDED.

const { readSessionsEntries } = require("../lib/claude-sessions");

const ENTRYPOINT = "claude-vscode";

// canRename(sid) -> true only when the environment and the session's newest entry both say so. One read only: updatedAt
// moves on between two. Any doubt about which entry is the newest answers false.
function canRename(sid) {
  if (process.env.CLAUDE_CODE_ENTRYPOINT !== ENTRYPOINT || process.env.CLAUDE_CODE_SESSION_ATTENDED !== "1") return false;
  try {
    const entries = readSessionsEntries(["sessionId", "updatedAt", "entrypoint"], { optional: ["updatedAt", "entrypoint"], strict: true });
    if (!Array.isArray(entries)) return false;
    const mine = entries.filter((e) => e.sessionId === sid);
    if (mine.length === 0 || mine.some((e) => e.updatedAt === undefined)) return false;
    return mine.reduce((a, e) => (e.updatedAt > a.updatedAt ? e : a)).entrypoint === ENTRYPOINT;
  } catch {
    return false;
  }
}

module.exports = { canRename };
