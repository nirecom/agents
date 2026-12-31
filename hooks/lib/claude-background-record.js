"use strict";
// The record Claude Code keeps of one background session (#3380): <claudeDir>/jobs/<first 8 digits>/state.json. The
// format is not public, so anything unexpected reads as "no record".

const fs = require("fs");
const path = require("path");

const SHORT_ID_RE = /^[0-9a-f]{8}$/i;
const isStr = (v) => typeof v === "string" && v !== "";

// readBackgroundRecord(claudeDir, shortId) -> {state: string | null, ids: [session ID]} | null (no file, unreadable, or
// an ID that is not 8 hex digits). ids holds both session IDs: /clear changes only resumeSessionId.
function readBackgroundRecord(claudeDir, shortId) {
  if (!isStr(claudeDir) || !SHORT_ID_RE.test(String(shortId))) return null;
  let o;
  try {
    o = JSON.parse(fs.readFileSync(path.join(claudeDir, "jobs", String(shortId).toLowerCase(), "state.json"), "utf8"));
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  return { state: isStr(o.state) ? o.state : null, ids: [...new Set([o.sessionId, o.resumeSessionId].filter(isStr))] };
}

module.exports = { readBackgroundRecord, SHORT_ID_RE };
