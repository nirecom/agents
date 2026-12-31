"use strict";
// How this session can carry a name into Claude Code (#3326, #3396). The app that runs the session decides it:
//   {kind:"tool", tool, nameKey, askedKey, fixed} — the model calls that rename tool; askedKey is the input that tells
//     whether the user asked for the name, null for a tool that cannot tell it.
//   {kind:"record"} — no such tool: the model records the name and the hook gives it on the next prompt.
//   null — nobody attends the session (`claude -p`), an app not measured, or any doubt.

const { readSessionsEntries } = require("../lib/claude-sessions");

const CLI = "cli";
const MEANS = Object.freeze({
  "claude-vscode": Object.freeze({ kind: "tool", tool: "mcp__claude-vscode__renameSession", nameKey: "name", askedKey: "isAskedFor", fixed: Object.freeze({}) }),
  "claude-desktop": Object.freeze({ kind: "tool", tool: "mcp__ccd_session_mgmt__set_session_title", nameKey: "title", askedKey: null, fixed: Object.freeze({ session_id: "self" }) }),
  [CLI]: Object.freeze({ kind: "record" }),
});
const TOOLS = Object.freeze(Object.values(MEANS).filter((m) => m.kind === "tool"));

// newestEntry(sid) -> the session's newest entry, or null when which one is the newest is in doubt. One read only:
// updatedAt moves on between two.
function newestEntry(sid) {
  const entries = readSessionsEntries(["sessionId", "updatedAt", "entrypoint", "kind"], { optional: ["updatedAt", "entrypoint", "kind"], strict: true });
  if (!Array.isArray(entries)) return null;
  const mine = entries.filter((e) => e.sessionId === sid);
  if (mine.length === 0 || mine.some((e) => e.updatedAt === undefined)) return null;
  return mine.reduce((a, e) => (e.updatedAt > a.updatedAt ? e : a));
}

// meansOf(sid) -> the means of the session, from the environment and the session's newest entry together. A background
// `claude --bg` session is unattended by the environment, yet a person reads its name in the session list.
function meansOf(sid) {
  const app = process.env.CLAUDE_CODE_ENTRYPOINT;
  if (typeof app !== "string" || !Object.hasOwn(MEANS, app)) return null;
  const attended = process.env.CLAUDE_CODE_SESSION_ATTENDED;
  if (attended !== "1" && !(app === CLI && attended === "0")) return null;
  try {
    const entry = newestEntry(sid);
    if (!entry || entry.entrypoint !== app) return null;
    return attended === "1" || entry.kind === "background" ? MEANS[app] : null;
  } catch {
    return null;
  }
}

// toolNamed(name) -> the tool means whose tool has that name, or null.
const toolNamed = (name) => TOOLS.find((m) => m.tool === name) || null;

// byRecord(means) -> whether a name goes through bin/record-session-title: only the record can tell whose it is.
const byRecord = (means) => Boolean(means) && (means.kind === "record" || means.askedKey === null);

// callOf(means, name, asked) -> {tool, input} of the one tool call that gives the name.
const callOf = (means, name, asked) => ({
  tool: means.tool,
  input: { ...means.fixed, [means.nameKey]: name, ...(means.askedKey ? { [means.askedKey]: asked } : {}) },
});

module.exports = { TOOLS, meansOf, toolNamed, byRecord, callOf };
