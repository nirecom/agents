"use strict";
// Host-wide session reservations (#3228 decision 1): records that hold back one session of the host for a purpose
// (only "qcd-fixer" today) until a session claims and consumes it, it is released, or it expires (TTL_MS).
// File {version: 1, reservations: [{id, purpose, issue, holder_session, reserved_at, expires_at, claimed_by}]}, written
// only by tmp + rename under <file>.lock (jsonl-rotating-log withLock), so the lock-free readAll never sees a partial file.
// A file that parses to any other shape is invalid: readers report it, writers refuse and leave it as it is.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { withLock } = require("./jsonl-rotating-log");
const { refKey } = require("./issue-identity");

// Named exception to "agents state follows AGENTS_STATE_DIR": repos whose .env set different AGENTS_STATE_DIR values
// would split the file and its lock, and the host would lose its one lock (#3228 decision 1). Precedent: RUN_ALL_CACHE_DIR.
const RESERVATIONS_SUBDIR = path.join(".agents", "session-reservations");
const VERSION = 1;
const PURPOSE_QCD_FIXER = "qcd-fixer";
// ~95th percentile of session wall time over the past 30 days (waits for the user and for peers included).
const TTL_MS = 120 * 3600 * 1000;
const RESERVE_WAIT_MS = 15000;
const CLAIM_WAIT_MS = 2000;
const RENAME_TRIES = 5;

const reservationsFile = () => path.join(os.homedir(), RESERVATIONS_SUBDIR, "reservations.json");
const lockFile = () => `${reservationsFile()}.lock`;

const isStr = (v) => typeof v === "string" && v !== "";
// Every field a reader decides on: a bad expires_at would otherwise read as expired and be pruned, freeing capacity.
const isRecord = (r) => !!r && typeof r === "object" && !Array.isArray(r) && [r.id, r.purpose, r.issue].every(isStr)
  && isStr(r.expires_at) && Number.isFinite(Date.parse(r.expires_at)) && (r.claimed_by === null || isStr(r.claimed_by));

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

const isLive = (r, nowMs) => Date.parse(r.expires_at) > nowMs;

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

// prune(records, nowMs, consumedIds) -> the records still live and not consumed.
const prune = (records, nowMs, consumedIds) => records.filter((r) => isLive(r, nowMs) && !(consumedIds || []).includes(r.id));

const listOf = (records) => records.map((r) => ({ issue: r.issue, reserved_at: r.reserved_at, expires_at: r.expires_at, claimed_by: r.claimed_by }));

// reserve({issue, holder, nowMs, census}) -> {status: "reserved"|"already", id, value?} | {status: "refused", reason:
// "unknown"|"running"|"no-capacity", records}. "running": the issue's record is claimed by a live session, so a 2nd
// fixer is refused. census() runs under the lock and returns the session-census detail (takeCensusDetail). Throws
// ELOCKWAIT, EINVALID or a write error.
function reserve(o) {
  const key = refKey(o.issue);
  fs.mkdirSync(path.dirname(reservationsFile()), { recursive: true });
  return locked(RESERVE_WAIT_MS, (records) => {
    const c = o.census();
    const kept = prune(records, o.nowMs, c.unknown ? [] : c.consumedIds);
    const save = () => { if (kept.length !== records.length) writeAll(kept); };
    const mine = kept.find((r) => r.purpose === PURPOSE_QCD_FIXER && r.issue === key);
    if (mine && !mine.claimed_by) {
      // Renewed: the caller reserves again right before it starts the fixer session, which must not expire under it.
      mine.expires_at = new Date(o.nowMs + TTL_MS).toISOString();
      writeAll(kept);
      return { status: "already", id: mine.id };
    }
    // Before "running": an unknown census cannot tell whether the claimer still lives.
    if (c.unknown) return { status: "refused", reason: "unknown", records: listOf(kept) };
    if (mine) { save(); return { status: "refused", reason: "running", records: listOf(kept) }; }
    if (c.qcdMaxFixerSessions < 1) { save(); return { status: "refused", reason: "no-capacity", records: listOf(kept) }; }
    const id = `${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
    kept.push({ id, purpose: PURPOSE_QCD_FIXER, issue: key, holder_session: o.holder, reserved_at: new Date(o.nowMs).toISOString(), expires_at: new Date(o.nowMs + TTL_MS).toISOString(), claimed_by: null });
    writeAll(kept);
    return { status: "reserved", id, value: c.qcdMaxFixerSessions - 1 };
  });
}

// release(issue) -> the number of records dropped. No file: 0, nothing created.
function release(issue) {
  const key = refKey(issue);
  if (!fs.existsSync(reservationsFile())) return 0;
  return locked(RESERVE_WAIT_MS, (records) => {
    const kept = records.filter((r) => !(r.purpose === PURPOSE_QCD_FIXER && r.issue === key));
    if (kept.length !== records.length) writeAll(kept);
    return records.length - kept.length;
  });
}

// claimFor(sessionId, refs[{repo, number}]) -> the number of records claimed. Fail-open: any error (a held lock past
// CLAIM_WAIT_MS included) claims nothing; the census rule 4 fallback then covers the session.
function claimFor(sessionId, refs) {
  try {
    const keys = (Array.isArray(refs) ? refs : []).map((r) => refKey(r));
    if (!sessionId || keys.length === 0 || !fs.existsSync(reservationsFile())) return 0;
    const nowMs = Date.now();
    return locked(CLAIM_WAIT_MS, (records) => {
      let n = 0;
      const next = records.map((r) => {
        if (r.claimed_by || !isLive(r, nowMs) || !keys.includes(r.issue)) return r;
        n += 1;
        return Object.assign({}, r, { claimed_by: sessionId });
      });
      if (n) writeAll(next);
      return n;
    });
  } catch {
    return 0;
  }
}

module.exports = {
  PURPOSE_QCD_FIXER, TTL_MS, reservationsFile, readAll, isLive, prune, reserve, release, claimFor,
};
