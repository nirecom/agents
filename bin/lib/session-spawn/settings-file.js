"use strict";
// The settings file of a started session and its neighbours (#3380), under ~/.agents/session-spawn:
// <launch_id>.settings.json (may hold a credential: owner-only, never printed), .dir (the Claude folder of the launch),
// .id (the 8 digits, also read by the reservation) and .ended (when the end was first seen).
// The session reads its settings file again on a respawn, so sweep deletes a group only TTL_MS after a confirmed end.

const fs = require("fs");
const path = require("path");
const { claudeConfigDir } = require("../../../hooks/lib/claude-config-dir");
const { readBackgroundRecord, SHORT_ID_RE } = require("../../../hooks/lib/claude-background-record");
const { launchIdFile, isLaunched, isCurrentDir, ENDED } = require("../../../hooks/lib/session-reservations/stage");
const { TTL_MS } = require("../../../hooks/lib/session-reservations");
const ticket = require("../../../hooks/lib/session-handover/ticket");

const SETTINGS = ".settings.json";
const SUFFIXES = Object.freeze([SETTINGS, ".id", ".ended", ".dir"]);
const GROUP_RE = /^([0-9a-f-]{36})\.dir$/i;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIR = 0o700;

const fileOf = (launchId, suffix) => launchIdFile(launchId).replace(/\.id$/, suffix);
const spawnDir = () => path.dirname(launchIdFile("x"));

function readText(file) {
  try { return fs.readFileSync(file, "utf8").trim(); } catch { return null; }
}

function removeGroup(launchId) {
  for (const s of SUFFIXES) fs.rmSync(fileOf(launchId, s), { force: true });
}

// write({launchId, sessionEnv, localLlmFile}) -> the path for `--settings`. Keys other than env are copied as they are.
function write({ launchId, sessionEnv, localLlmFile }) {
  const base = localLlmFile ? JSON.parse(fs.readFileSync(localLlmFile, "utf8")) : {};
  fs.mkdirSync(spawnDir(), { recursive: true, mode: PRIVATE_DIR });
  if (process.platform !== "win32") fs.chmodSync(spawnDir(), PRIVATE_DIR);
  const options = { mode: PRIVATE_FILE, flag: "wx" };
  fs.writeFileSync(fileOf(launchId, ".dir"), `${claudeConfigDir()}\n`, options);
  const file = fileOf(launchId, SETTINGS);
  fs.writeFileSync(file, `${JSON.stringify({ ...base, env: sessionEnv }, null, 2)}\n`, options);
  return file;
}

// bind(launchId, attachId) -> whether the 8 digits were stored.
function bind(launchId, attachId) {
  try {
    fs.writeFileSync(launchIdFile(launchId), `${attachId}\n`, { mode: PRIVATE_FILE });
    return true;
  } catch {
    return false;
  }
}

function remove(file) {
  removeGroup(path.basename(file, SETTINGS));
}

const startedMs = (entry) => (typeof entry.startedAt === "number" ? entry.startedAt : Date.parse(entry.startedAt));

// hasEnded(launchId, dir, live) -> true, false, or null when the live list lacks the fields to tell.
function hasEnded(launchId, dir, live) {
  const id = readText(fileOf(launchId, ".id"));
  if (id !== null) {
    if (!SHORT_ID_RE.test(id)) return null;
    const record = readBackgroundRecord(dir, id);
    if (live.some((e) => isLaunched(id.toLowerCase(), record, e.sessionId))) return false;
    return record !== null && ENDED.includes(record.state);
  }
  if (live.some((e) => !Number.isFinite(startedMs(e)) || typeof e.kind !== "string")) return null;
  const madeMs = fs.statSync(fileOf(launchId, ".dir")).mtimeMs;
  return !live.some((e) => e.kind !== "interactive" && startedMs(e) >= madeMs);
}

// heldLaunches(nowMs) -> the launches a handover may still restart (#3334), or null when a marked ticket cannot be read.
function heldLaunches(nowMs) {
  try {
    const tickets = ticket.openIds({ nowMs }).map(ticket.read);
    return tickets.includes(null) ? null : new Set(tickets.map((t) => String(t.upstream.launch_id).toLowerCase()));
  } catch {
    return null;
  }
}

function sweepGroup(launchId, live, nowMs, held) {
  const dir = readText(fileOf(launchId, ".dir"));
  if (!dir || !isCurrentDir(dir)) return;
  const mark = fileOf(launchId, ".ended");
  if (held.has(launchId.toLowerCase())) { fs.rmSync(mark, { force: true }); return; }
  const ended = hasEnded(launchId, dir, live);
  if (ended === null) return;
  if (!ended) { fs.rmSync(mark, { force: true }); return; }
  const sinceMs = Date.parse(readText(mark) || "");
  if (!Number.isFinite(sinceMs)) fs.writeFileSync(mark, `${new Date(nowMs).toISOString()}\n`, { mode: PRIVATE_FILE });
  else if (nowMs - sinceMs > TTL_MS) removeGroup(launchId);
}

// sweep(live, nowMs): live is the live sessions [{sessionId, startedAt?, kind?}], or null when they cannot be read:
// nothing is deleted then. A group that fails is left for the next launch.
function sweep(live, nowMs) {
  if (!Array.isArray(live)) return;
  const held = heldLaunches(nowMs);
  if (held === null) return;
  let names;
  try { names = fs.readdirSync(spawnDir()); } catch { return; }
  for (const name of names) {
    const m = GROUP_RE.exec(name);
    if (!m) continue;
    try { sweepGroup(m[1], live, nowMs, held); } catch { /* the next launch looks again */ }
  }
}

module.exports = { write, bind, remove, sweep };
