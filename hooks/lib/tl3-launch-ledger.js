"use strict";
// hooks/lib/tl3-launch-ledger.js — the launch ledger of the TL3 helpers (#3333): one JSON line
// {"at", "session_id", "test"} per launch of a real Claude session. The helpers in tests/lib append, C-RCT reads.
// The default place hangs on the account's home, because tests swap HOME / USERPROFILE / AGENTS_STATE_DIR.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { toWindowsPath } = require("./branch-diff");
const { DEFAULT_MAX_ROTATED, appendJsonlRotating } = require("./jsonl-rotating-log");

function resolveLedgerPath(env = process.env) {
  if (env.TL3_LAUNCH_LEDGER) return toWindowsPath(env.TL3_LAUNCH_LEDGER);
  return path.join(os.userInfo().homedir, ".agents", "tl3-launch-ledger", "launches.jsonl");
}

// Never throws: {ok: true, path} or {ok: false, path, error}.
function appendLaunch({ sessionId, test, at }, env = process.env) {
  let ledgerPath = null;
  try {
    ledgerPath = resolveLedgerPath(env);
    const row = { at: at || new Date().toISOString(), session_id: sessionId, test };
    const r = appendJsonlRotating(ledgerPath, row);
    return r.ok ? { ok: true, path: ledgerPath } : { ok: false, path: ledgerPath, error: r.error };
  } catch (e) {
    return { ok: false, path: ledgerPath, error: e.code || e.message };
  }
}

function parseRow(line) {
  let row;
  try { row = JSON.parse(line); } catch { return null; }
  if (!row || typeof row.session_id !== "string" || Number.isNaN(Date.parse(row.at))) return null;
  return row;
}

// {ok, rows (oldest file first), oldestAt, error?}; ok is false when no file exists or one cannot be read.
function readLaunches(env = process.env) {
  const failed = (error) => ({ ok: false, rows: [], oldestAt: null, error });
  let rows = [];
  let found = false;
  try {
    const ledgerPath = resolveLedgerPath(env);
    // Newest file first: a rotation between two reads then repeats rows instead of losing them.
    for (let i = 0; i <= DEFAULT_MAX_ROTATED; i++) {
      let text;
      try { text = fs.readFileSync(i === 0 ? ledgerPath : `${ledgerPath}.${i}`, "utf8"); }
      catch (e) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      found = true;
      rows = text.split("\n").map(parseRow).filter(Boolean).concat(rows);
    }
  } catch (e) {
    return failed(e.code || e.message);
  }
  if (!found) return failed("ENOENT");
  let oldestAt = null;
  for (const { at } of rows) if (oldestAt === null || Date.parse(at) < Date.parse(oldestAt)) oldestAt = at;
  return { ok: true, rows, oldestAt };
}

module.exports = { resolveLedgerPath, appendLaunch, readLaunches };
