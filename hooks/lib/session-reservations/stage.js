"use strict";
// The state of one launch reservation (#3380). stageOf is the only rule; the census, the writers and release-fixer all
// read it, so none of them can count a launch differently from another.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { claudeConfigDir } = require("../claude-config-dir");
const { toWindowsPath } = require("../branch-diff");
const { readBackgroundRecord, SHORT_ID_RE } = require("../claude-background-record");

const LAUNCH_ID_RE = /^[A-Za-z0-9-]+$/;
// `done` proves an end only where the live list covers the session: its process may still run.
const ENDED = ["stopped", "failed", "done"];
const ENDED_ELSEWHERE = ["stopped", "failed"];

const launchIdFile = (launchId) => path.join(os.homedir(), ".agents", "session-spawn", `${launchId}.id`);

// readBoundId(launchId) -> the 8 digits the launcher stored right after `claude` returned, or null.
function readBoundId(launchId) {
  if (!LAUNCH_ID_RE.test(launchId)) return null;
  try {
    const id = fs.readFileSync(launchIdFile(launchId), "utf8").trim().toLowerCase();
    return SHORT_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

function isCurrentDir(dir) {
  const norm = (d) => { const p = path.resolve(toWindowsPath(d)); return process.platform === "win32" ? p.toLowerCase() : p; };
  return norm(dir) === norm(claudeConfigDir());
}

const idOf = (record, boundId) => { const id = record.spawn.short_id || boundId; return id ? id.toLowerCase() : null; };

// isLaunched(id, backgroundRecord, sessionId) -> whether sessionId is the session launched under id.
const isLaunched = (id, backgroundRecord, sessionId) => sessionId.slice(0, 8).toLowerCase() === id
  || (!!backgroundRecord && backgroundRecord.ids.includes(sessionId));

// launchOfSession(sessionId) -> {launch_id, attach_id} of the launch that started the session, or null (#3334). The
// background record must exist: the first 8 digits of a session ID alone may belong to another launch.
function launchOfSession(sessionId) {
  let names;
  try { names = fs.readdirSync(path.dirname(launchIdFile("x"))); } catch { return null; }
  for (const name of names.filter((n) => n.endsWith(".id"))) {
    const launchId = name.slice(0, -".id".length);
    const id = readBoundId(launchId);
    const record = id && readBackgroundRecord(claudeConfigDir(), id);
    if (record && isLaunched(id, record, sessionId)) return { launch_id: launchId, attach_id: id };
  }
  return null;
}

// stageOf(record, {live, boundId, backgroundRecord, nowMs, currentDir}) -> {stage, id, sessionId}. live: sid -> kindOf of
// hooks/lib/session-census.js. currentDir false: the launch used another Claude dir, so live cannot show its session.
// stage: launching (no ID yet) | expired (no ID by the deadline) | held (ID, end not confirmed) | ended |
// uninitialized | initialized | closed (the last three: its session is live).
function stageOf(record, o) {
  const past = Date.parse(record.spawn.launch_until) <= o.nowMs;
  const id = idOf(record, o.boundId);
  const at = (stage, sessionId) => ({ stage, id, sessionId: sessionId || null });
  if (!id) return at(past ? "expired" : "launching");
  const state = o.backgroundRecord && o.backgroundRecord.state;
  if (o.currentDir === false) return at(past && ENDED_ELSEWHERE.includes(state) ? "ended" : "held");
  const sid = [...o.live.keys()].find((s) => isLaunched(id, o.backgroundRecord, s));
  if (!sid) return at(past && ENDED.includes(state) ? "ended" : "held");
  const { kind } = o.live.get(sid);
  if (kind === null || kind === "pending") return at("uninitialized", sid);
  return at(kind === "closed" ? "closed" : "initialized", sid);
}

// stageNow(record, live, nowMs) -> stageOf's result over the files of the moment, read as .id -> background record.
function stageNow(record, live, nowMs) {
  const { spawn } = record;
  const boundId = spawn.short_id ? null : readBoundId(spawn.launch_id);
  const id = idOf(record, boundId);
  const backgroundRecord = id ? readBackgroundRecord(toWindowsPath(spawn.claude_dir), id) : null;
  return stageOf(record, { live, boundId, backgroundRecord, nowMs, currentDir: isCurrentDir(spawn.claude_dir) });
}

// isLaunchOf(record, sessionId) -> whether sessionId is the session this record's launch started.
function isLaunchOf(record, sessionId) {
  const { spawn } = record;
  const id = idOf(record, spawn.short_id ? null : readBoundId(spawn.launch_id));
  if (!id || !isCurrentDir(spawn.claude_dir)) return false;
  return isLaunched(id, readBackgroundRecord(toWindowsPath(spawn.claude_dir), id), sessionId);
}

module.exports = { stageOf, stageNow, isLaunchOf, launchOfSession, launchIdFile, isLaunched, isCurrentDir, ENDED };
