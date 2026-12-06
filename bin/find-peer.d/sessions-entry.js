"use strict";
// The Claude Code sessions entry (#3203): <claudeConfigDir()>/sessions/*.json, one file per live session
// holding {sessionId, name, updatedAt}. The format is not public, so a file of any other shape is ignored
// and the caller falls back to the " sid-xxxxxxxx" suffix. Only regular files ending in .json directly
// under sessions/ are opened; any other file (*.key included) is never opened, whatever its contents.

const fs = require("fs");
const path = require("path");
const { claudeConfigDir } = require(path.join(__dirname, "..", "..", "hooks", "lib", "claude-config-dir"));

const UNAVAILABLE = "unavailable";

// entryOf(text) -> {sessionId, name, updatedAt} when the three fields have their types, else null.
function entryOf(text) {
  let o;
  try { o = JSON.parse(text); } catch (_) { return null; }
  if (!o || typeof o !== "object") return null;
  const { sessionId, name, updatedAt } = o;
  if (typeof sessionId !== "string" || sessionId === "") return null;
  if (typeof name !== "string" || name === "") return null;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  return { sessionId, name, updatedAt };
}

// readSessionsEntries() -> [{sessionId, name, updatedAt}], or "unavailable" when the dir is missing or
// unreadable or holds no valid entry.
function readSessionsEntries() {
  const dir = path.join(claudeConfigDir(), "sessions");
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return UNAVAILABLE; }
  const out = [];
  for (const ent of ents) {
    if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
    let text;
    try { text = fs.readFileSync(path.join(dir, ent.name), "utf8"); } catch (_) { continue; }
    const e = entryOf(text);
    if (e) out.push(e);
  }
  return out.length > 0 ? out : UNAVAILABLE;
}

module.exports = { readSessionsEntries, UNAVAILABLE };
