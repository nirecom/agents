"use strict";
// The Claude Code sessions entry for find-peer (#3203): {sessionId, name, updatedAt} per live session, read through
// the shared reader hooks/lib/claude-sessions.js. A file of any other shape is ignored and the caller falls back to
// the " sid-xxxxxxxx" suffix.

const path = require("path");
const S = require(path.join(__dirname, "..", "..", "hooks", "lib", "claude-sessions"));

const UNAVAILABLE = S.UNAVAILABLE;

// readSessionsEntries() -> [{sessionId, name, updatedAt}], or "unavailable" when the dir is missing or
// unreadable or holds no valid entry.
function readSessionsEntries() {
  return S.readSessionsEntries(["sessionId", "name", "updatedAt"]);
}

module.exports = { readSessionsEntries, UNAVAILABLE };
