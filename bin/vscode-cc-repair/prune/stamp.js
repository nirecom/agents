// The prune stamp (#2508): <home>/.claude/vscode-cc-repair/prune-stamp.json records, per
// session-store root, the base time an incremental run may trust (baseMs) and the time of
// the last full scan (fullScanMs). Anything it cannot vouch for reads as "no stamp", which
// costs a full scan and nothing else. Writing is tmp + rename so a reader never sees half a file.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { warn, pathKey } = require('../primitives');

const STAMP_VERSION = 1;
const HOURS_SETTING = 'VSCODE_CC_PRUNE_FULL_SCAN_HOURS';
const DEFAULT_HOURS = 24;
// A clock that stepped back a little must not throw the stamp away; ten minutes covers it.
const FUTURE_SLACK_MS = 10 * 60 * 1000;

function stampPath(home) {
  return path.join(String(home == null ? os.homedir() : home), '.claude', 'vscode-cc-repair', 'prune-stamp.json');
}

const rootKey = (root) => pathKey(root);

// readStamp(home) -> { version, roots } or null when missing, unreadable or malformed.
function readStamp(home) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stampPath(home), 'utf8'));
    if (!parsed || parsed.version !== STAMP_VERSION) return null;
    if (!parsed.roots || typeof parsed.roots !== 'object' || Array.isArray(parsed.roots)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const usableTime = (value, now) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= now + FUTURE_SLACK_MS;

// rootEntry(stamp, root, now) -> { baseMs, fullScanMs } or null when the entry cannot be trusted.
function rootEntry(stamp, root, now) {
  const entry = stamp && stamp.roots ? stamp.roots[rootKey(root)] : null;
  if (!entry || typeof entry !== 'object') return null;
  if (!usableTime(entry.baseMs, now) || !usableTime(entry.fullScanMs, now)) return null;
  return { baseMs: entry.baseMs, fullScanMs: entry.fullScanMs };
}

// fullScanHours() -> a non-negative integer; an invalid setting warns once and reads as 24.
function fullScanHours() {
  let raw;
  try {
    const { classifyConfigFlag } = require('../../../hooks/lib/config-flag.js');
    raw = classifyConfigFlag(HOURS_SETTING, String(DEFAULT_HOURS)).value;
  } catch {
    raw = String(DEFAULT_HOURS);
  }
  const text = String(raw).trim();
  if (/^\d+$/.test(text)) return Number(text);
  warn(HOURS_SETTING + ' must be a non-negative integer (hours); using ' + DEFAULT_HOURS);
  return DEFAULT_HOURS;
}

// writeStamp(home, updates) — updates: [{ root, baseMs, fullScanMs }]. Other roots' entries are
// kept. Returns true on success; a failure is one warning line and never changes the exit code.
function writeStamp(home, updates) {
  const file = stampPath(home);
  const previous = readStamp(home);
  const next = { version: STAMP_VERSION, roots: Object.assign({}, previous ? previous.roots : {}) };
  for (const u of updates) next.roots[rootKey(u.root)] = { baseMs: u.baseMs, fullScanMs: u.fullScanMs };
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(next) + '\n');
    fs.renameSync(tmp, file);
    return true;
  } catch (error) {
    warn('prune stamp not written (' + (error.code || 'EIO') + '): ' + file);
    return false;
  }
}

module.exports = {
  STAMP_VERSION, HOURS_SETTING, DEFAULT_HOURS, FUTURE_SLACK_MS,
  stampPath, readStamp, rootEntry, fullScanHours, writeStamp,
};
