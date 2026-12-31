"use strict";
// Host-wide session reservations (#3228 decision 1): records that hold back one session of the host until a session
// claims and consumes it, it is released, or it expires. Two purposes: "qcd-fixer" (here, TTL_MS) and "session-spawn"
// (./session-reservations/spawn.js, #3380), which carries `spawn` and which the QCD fixer calls here only respect.
// File {version: 1, reservations: [{id, purpose, issue, holder_session, reserved_at, expires_at, claimed_by, spawn?}]},
// written only by tmp + rename under <file>.lock (jsonl-rotating-log withLock), so the lock-free readAll never sees a
// partial file. A file that parses to any other shape is invalid: readers report it, writers refuse and leave it.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { withLock } = require("./jsonl-rotating-log");
const { refKey } = require("./issue-identity");
const { PURPOSE_QCD_FIXER, isSpawn, isFixer, isRecord, isLive } = require("./session-reservations/record");
const { isLaunchOf } = require("./session-reservations/stage");
const { sessionHolding } = require("./session-reservations/running");
const { settle } = require("./session-reservations/settle");

// Named exception to "agents state follows AGENTS_STATE_DIR": repos whose .env set different AGENTS_STATE_DIR values
// would split the file and its lock, and the host would lose its one lock (#3228 decision 1). Precedent: RUN_ALL_CACHE_DIR.
const RESERVATIONS_SUBDIR = path.join(".agents", "session-reservations");
const VERSION = 1;
// ~95th percentile of session wall time over the past 30 days (waits for the user and for peers included).
const TTL_MS = 120 * 3600 * 1000;
const RESERVE_WAIT_MS = 15000;
const CLAIM_WAIT_MS = 2000;
const RENAME_TRIES = 5;

const reservationsFile = () => path.join(os.homedir(), RESERVATIONS_SUBDIR, "reservations.json");
const lockFile = () => `${reservationsFile()}.lock`;
const newId = () => `${process.pid}.${crypto.randomBytes(4).toString("hex")}`;

// parse(text) -> [record] | null (null: not decision 1's shape).
function parse(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return null; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.version !== VERSION) return null;
  if (!Array.isArray(doc.reservations) || !doc.reservations.every(isRecord)) return null;
  return doc.reservations;
}

// readAll() -> {ok: true, records} (no file: no records) | {ok: false}. No lock.
function readAll() {
  let text;
  try { text = fs.readFileSync(reservationsFile(), "utf8"); } catch (e) {
    return e && e.code === "ENOENT" ? { ok: true, records: [] } : { ok: false };
  }
  const records = parse(text);
  return records ? { ok: true, records } : { ok: false };
}

function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

// writeAll(records): tmp + rename; a rename Windows refuses while a reader holds the file is retried a few times.
function writeAll(records) {
  const file = reservationsFile();
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, reservations: records }));
  for (let i = 1; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (i >= RENAME_TRIES || !["EPERM", "EACCES", "EBUSY"].includes(e && e.code)) {
        try { fs.rmSync(tmp, { force: true }); } catch { /* already gone */ }
        throw e;
      }
      sleepMs(50 * i);
    }
  }
}

// locked(maxWaitMs, fn) -> fn(records) under the lock; throws ELOCKWAIT past the wait and EINVALID on a bad file.
function locked(maxWaitMs, fn) {
  return withLock(lockFile(), { maxWaitMs }, () => {
    const r = readAll();
    if (!r.ok) { const e = new Error(`invalid reservations file: ${reservationsFile()}`); e.code = "EINVALID"; throw e; }
    return fn(r.records);
  });
}

const listOf = (records) => records.map((r) => ({ purpose: r.purpose, issue: r.issue, reserved_at: r.reserved_at, expires_at: r.expires_at, claimed_by: r.claimed_by }));

const launchFor = (records, key) => records.find((r) => isSpawn(r) && r.spawn.issues.includes(key));
const launchFields = (r) => ({ attachId: r.spawn.short_id, recordId: r.id, claudeDir: r.spawn.claude_dir });

// settledOr(records, census, nowMs) -> settle's {records, changed}. An unknown census shows no live session, so only the
// unclaimed QCD fixer reservations past their expires_at are dropped.
function settledOr(records, c, nowMs) {
  if (!c.unknown) return settle(records, { live: c.live, nowMs });
  const kept = records.filter((r) => isSpawn(r) || r.claimed_by || isLive(r, nowMs));
  return { records: kept, changed: kept.length !== records.length };
}

// reserve({issue, holder, nowMs, census}) -> {status: "reserved"|"already", id, value?} | {status: "refused", reason:
// "unknown"|"starting"|"running"|"no-capacity", records, sessionId?} (starting: + attachId, recordId, claudeDir). "starting": a launch holds the issue;
// "running": a live session claimed the issue's record or, with sessionId, works on it. census() runs under the lock and
// returns the session-census detail (takeCensusDetail). Throws ELOCKWAIT, EINVALID or a write error.
function reserve(o) {
  const key = refKey(o.issue);
  fs.mkdirSync(path.dirname(reservationsFile()), { recursive: true });
  return locked(RESERVE_WAIT_MS, (records) => {
    const c = o.census();
    const now = settledOr(records, c, o.nowMs);
    const kept = now.records;
    const refuse = (reason, extra) => {
      if (now.changed && !c.unknown) writeAll(kept);
      return Object.assign({ status: "refused", reason, records: listOf(kept) }, extra);
    };
    const launch = launchFor(kept, key);
    if (launch) return c.unknown ? refuse("unknown") : refuse("starting", launchFields(launch));
    const mine = kept.find((r) => isFixer(r) && r.issue === key);
    if (mine && !mine.claimed_by) {
      // Renewed: the caller reserves again right before it starts the fixer session, which must not expire under it.
      mine.expires_at = new Date(o.nowMs + TTL_MS).toISOString();
      writeAll(kept);
      return { status: "already", id: mine.id };
    }
    // Before "running": an unknown census cannot tell whether the claimer still lives.
    if (c.unknown) return refuse("unknown");
    if (mine) return refuse("running");
    const held = sessionHolding([key], c.live);
    if (held) return refuse(held.status, { sessionId: held.sessionId });
    if (c.qcdMaxFixerSessions < 1) return refuse("no-capacity");
    const id = newId();
    writeAll([...kept, { id, purpose: PURPOSE_QCD_FIXER, issue: key, holder_session: o.holder, reserved_at: new Date(o.nowMs).toISOString(), expires_at: new Date(o.nowMs + TTL_MS).toISOString(), claimed_by: null }]);
    return { status: "reserved", id, value: c.qcdMaxFixerSessions - 1 };
  });
}

// release(issue, {census, nowMs}) -> {status: "released", count} | {status: "refused", reason: "starting" | "unknown",
// records} (starting: as reserve). No file: 0, nothing created. census() runs only when a launch holds the issue.
function release(issue, o) {
  const key = refKey(issue);
  if (!fs.existsSync(reservationsFile())) return { status: "released", count: 0 };
  return locked(RESERVE_WAIT_MS, (records) => {
    let now = { records, changed: false };
    if (launchFor(records, key)) {
      const c = o.census();
      now = settledOr(records, c, o.nowMs);
      const launch = launchFor(now.records, key);
      if (launch) {
        if (now.changed && !c.unknown) writeAll(now.records);
        return Object.assign({ status: "refused", reason: c.unknown ? "unknown" : "starting", records: listOf(now.records) }, c.unknown ? null : launchFields(launch));
      }
    }
    const kept = now.records.filter((r) => !(isFixer(r) && r.issue === key));
    const count = now.records.length - kept.length;
    if (count || now.changed) writeAll(kept);
    return { status: "released", count };
  });
}

// claimFor(sessionId, refs[{repo, number}]) -> the number of records claimed. A launch reservation is never claimed: the
// one that started this session only gives up the reservations it took over. Fail-open: any error (a held lock past
// CLAIM_WAIT_MS included) claims nothing; the census then finds the owner in the session state.
function claimFor(sessionId, refs) {
  try {
    const keys = (Array.isArray(refs) ? refs : []).map((r) => refKey(r));
    if (!sessionId || keys.length === 0 || !fs.existsSync(reservationsFile())) return 0;
    const nowMs = Date.now();
    return locked(CLAIM_WAIT_MS, (records) => {
      let n = 0;
      const next = records.map((r) => {
        if (isSpawn(r)) {
          return r.spawn.prior.length && isLaunchOf(r, sessionId) ? Object.assign({}, r, { spawn: Object.assign({}, r.spawn, { prior: [] }) }) : r;
        }
        if (r.claimed_by || !isLive(r, nowMs) || !keys.includes(r.issue)) return r;
        n += 1;
        return Object.assign({}, r, { claimed_by: sessionId });
      });
      if (next.some((r, i) => r !== records[i])) writeAll(next);
      return n;
    });
  } catch {
    return 0;
  }
}

module.exports = {
  PURPOSE_QCD_FIXER, TTL_MS, RESERVE_WAIT_MS, reservationsFile, newId, readAll, writeAll, locked, isLive, reserve, release, claimFor,
};
