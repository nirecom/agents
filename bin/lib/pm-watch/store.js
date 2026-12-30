"use strict";
// The PM watch record (#2944), one file per PM: <state root>/pm-watch/<PM id>.json holds
// {registration: {session, claude: {pid, start_ms}, cli: {pid, start_ms}, at} | null, next_at, stalls, waits}.
// stalls {sid: {activity_ms, at}} and waits {sid: {set_seq, at}} are what was reported already, kept 30 days.

const fs = require("node:fs");
const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const { listStateRoots } = require(path.join(HOOKS, "workflow-state", "state-io", "state-root"));
const { renameWithRetry } = require(path.join(HOOKS, "workflow-state", "state-io", "rename-retry"));
const { readSessionsEntries } = require(path.join(HOOKS, "lib", "claude-sessions"));

const MARK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PM_ID_RE = /^[A-Za-z0-9-]{1,40}$/;

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function recordPath(pmId) {
  if (!PM_ID_RE.test(String(pmId))) throw new Error(`invalid PM id: ${pmId}`);
  return path.join(listStateRoots()[0], "pm-watch", `${pmId}.json`);
}

function liveMarks(marks, now) {
  const kept = Object.entries(isObj(marks) ? marks : {}).filter(([, m]) => isObj(m) && now - Date.parse(m.at) <= MARK_TTL_MS);
  return Object.fromEntries(kept);
}

// parse(text, now) -> the record, or null when text is not one.
function parse(text, now) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!isObj(o)) return null;
  return {
    registration: isObj(o.registration) ? o.registration : null,
    next_at: Number.isFinite(o.next_at) ? o.next_at : null,
    stalls: liveMarks(o.stalls, now),
    waits: liveMarks(o.waits, now),
  };
}

// readRecord(pmId, {now}) -> {record, corrupt}; the caller holds the PM lock. A corrupt file is moved to <file>.bad and
// reads as an empty record. Throws when the file is there and cannot be read.
function readRecord(pmId, { now }) {
  const file = recordPath(pmId);
  let text = "{}";
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const record = parse(text, now);
  if (record) return { record, corrupt: false };
  renameWithRetry(file, `${file}.bad`);
  return { record: parse("{}", now), corrupt: true };
}

// peekRegistration(pmId) -> {registration, next_at}, both null without a readable record; needs no lock, moves nothing.
function peekRegistration(pmId) {
  let record = null;
  try { record = parse(fs.readFileSync(recordPath(pmId), "utf8"), Date.now()); } catch { /* nothing to see */ }
  return { registration: record && record.registration, next_at: record && record.next_at };
}

// writeRecord(pmId, record) — replaces the file atomically; the caller holds the PM lock.
function writeRecord(pmId, record) {
  const file = recordPath(pmId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(record));
    renameWithRetry(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// claudePidOf(sid, isAlive) -> the pid of the Claude Code process running session sid, or null when no entry is sid's.
// Throws when the sessions entries cannot tell. A crashed process may leave its entry, so a live pid is preferred.
function claudePidOf(sid, isAlive) {
  const pidsIn = (entries) => (Array.isArray(entries) ? entries.filter((e) => e.sessionId === sid).map((e) => e.pid) : []);
  const pids = pidsIn(readSessionsEntries(["sessionId", "pid"]));
  if (pids.length > 0) return pids.find(isAlive) || pids[0];
  const all = readSessionsEntries(["sessionId", "pid"], { strict: true });
  if (!Array.isArray(all)) throw new Error("the Claude Code sessions entries cannot be read");
  return pidsIn(all)[0] || null;
}

module.exports = { recordPath, readRecord, peekRegistration, writeRecord, claudePidOf };
