"use strict";
// The Claude Code sessions entry (#3203, shared since #3228): <claudeConfigDir()>/sessions/*.json, one file per live
// session. The format is not public, so an entry whose asked fields lack their types is dropped. Only regular files
// ending in .json directly under sessions/ are opened; any other file (*.key included) is never opened.
// fs is called through the module object so a test spy sees every listing and every read.

const fs = require("fs");
const path = require("path");
const { claudeConfigDir } = require("./claude-config-dir");

const UNAVAILABLE = "unavailable";
const DEADLINE_EXCEEDED = "deadline-exceeded";

const VALIDATORS = {
  sessionId: (v) => typeof v === "string" && v !== "",
  name: (v) => typeof v === "string" && v !== "",
  updatedAt: (v) => typeof v === "number" && Number.isFinite(v),
  pid: (v) => Number.isSafeInteger(v) && v > 0,
};

// entryOf(text, fields) -> an object holding only fields when each passes its validator, else null.
function entryOf(text, fields) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const out = {};
  for (const f of fields) {
    if (!VALIDATORS[f](o[f])) return null;
    out[f] = o[f];
  }
  return out;
}

// readSessionsEntries(fields, {deadline, now}) -> [entry] | UNAVAILABLE (no dir, unreadable, or no valid entry) |
// DEADLINE_EXCEEDED (the clock reached deadline before a file was opened; the partial list is discarded).
// Throws on a field name outside VALIDATORS: a caller bug.
function readSessionsEntries(fields, opts) {
  for (const f of fields) if (!Object.prototype.hasOwnProperty.call(VALIDATORS, f)) throw new Error(`claude-sessions: unknown field: ${f}`);
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : Date.now;
  const late = () => Number.isFinite(o.deadline) && now() >= o.deadline;
  const dir = path.join(claudeConfigDir(), "sessions");
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return UNAVAILABLE; }
  const out = [];
  for (const ent of ents) {
    if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
    if (late()) return DEADLINE_EXCEEDED;
    let text;
    try { text = fs.readFileSync(path.join(dir, ent.name), "utf8"); } catch { continue; }
    const e = entryOf(text, fields);
    if (e) out.push(e);
  }
  return out.length > 0 ? out : UNAVAILABLE;
}

// isPidAlive(pid) -> false only when signal 0 says ESRCH; EPERM and any other error count as alive.
function isPidAlive(pid) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !(e && e.code === "ESRCH");
  }
}

module.exports = { readSessionsEntries, isPidAlive, UNAVAILABLE, DEADLINE_EXCEEDED };
