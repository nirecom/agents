"use strict";
// hooks/lib/presentation-record.js — the presentation record (#2935 S3): what a writer outside the
// Stop hook (bin/plan-link, show-plan-link after-write, bin/pr-link, pr-created-link) showed for one
// member, per prompt turn. One file per member, <stateDir>/<sid>.presentation-record-<member>.json,
// written atomically (tmp + rename) under <record>.lock. Inside one prompt turn a write appends a version (identity
// history, newest 20); a new turn starts a new record with a new recordId. The Stop hook turns the
// record into a receipt; CONFIRM / USER_VERIFIED spend it by recordId.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getSessionStateDir } = require("../workflow-state");
const { PLAN_ARTIFACT_NAMES } = require("../workflow-state/plan-step-table");
const { readPromptTurn } = require("./prompt-turn-id");
const { withLock } = require("./jsonl-rotating-log");

const SID_RE = /^[A-Za-z0-9_-]+$/;
const MAX_VERSIONS = 20;
const RENAME_TRIES = 20;
// A writer holds the record lock for one read and one rename; past this wait the write fails closed.
const LOCK_WAIT_MS = 3000;
// Record fields the Stop and the recovery add (record-to-receipt): a Stop block mark, the recovery
// cursor and the count of recovery reads the budget cut short.
const CARRIED = Object.freeze(["blockedAt", "recoveryFrom", "recoveryCuts"]);
// The presented members: the three plan artifacts and the release's user verification.
const RECORD_MEMBERS = Object.freeze(PLAN_ARTIFACT_NAMES.concat(["user_verification"]));

const validSid = (sid) => typeof sid === "string" && SID_RE.test(sid);
const validKey = (sid, member) => validSid(sid) && RECORD_MEMBERS.includes(member);
const nonEmpty = (s) => typeof s === "string" && s !== "";

function recordPath(sid, member) {
  return path.join(getSessionStateDir(sid), `${sid}.presentation-record-${member}.json`);
}

function wellFormed(r) {
  return !!r && typeof r === "object" && !Array.isArray(r) && nonEmpty(r.recordId) && nonEmpty(r.member) &&
    Array.isArray(r.versions) && r.versions.length > 0;
}

// readRecord(sid, member) -> the record, or null when absent, unreadable or malformed; never throws.
function readRecord(sid, member) {
  if (!validKey(sid, member)) return null;
  try {
    const r = JSON.parse(fs.readFileSync(recordPath(sid, member), "utf8"));
    return wellFormed(r) ? r : null;
  } catch (_) {
    return null;
  }
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// writeAtomic(file, body) -> true when renamed into place. A concurrent rename onto the same file can
// fail transiently on Windows (EPERM / EBUSY / EACCES), so the rename is retried briefly.
function writeAtomic(file, body) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(body), { encoding: "utf8", flag: "wx" });
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, file);
        return true;
      } catch (e) {
        if (i >= RENAME_TRIES || !["EPERM", "EBUSY", "EACCES"].includes(e && e.code)) throw e;
        sleepMs(10 + i * 5);
      }
    }
  } catch (_) {
    try { fs.unlinkSync(tmp); } catch (_e) { /* tmp never written */ }
    return false;
  }
}

// underLock(sid, member, fn) -> fn() run while holding <record>.lock, or `failed` when the lock is not
// taken in time or fn throws (fail closed). Every read-modify-write of the record goes through it, so
// two writers never read the same base and drop each other's version. The lock is not reentrant: fn
// must never call another locked writer.
function underLock(sid, member, fn, failed) {
  try {
    const file = recordPath(sid, member);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return withLock(`${file}.lock`, { maxWaitMs: LOCK_WAIT_MS }, fn);
  } catch (_) {
    return failed;
  }
}

function currentTurnId(sid) {
  const t = readPromptTurn(sid);
  return t ? t.turnId : null;
}

// writeRecord(sid, member, {link, identity, writer, awaitsSentinel, spentAt?}) -> the written record,
// or null. The same prompt turn (and an unspent record) appends a version; otherwise a new record.
function writeRecord(sid, member, fields) {
  const f = fields || {};
  if (!validKey(sid, member) || !f.identity || typeof f.identity !== "object" || !nonEmpty(f.writer)) return null;
  const turnId = currentTurnId(sid);
  const link = {};
  for (const k of ["url", "path", "reason"]) if (f.link && nonEmpty(f.link[k])) link[k] = f.link[k];
  if (f.link && /^\d+$/.test(String(f.link.number || ""))) link.number = String(f.link.number);
  return underLock(sid, member, () => {
    const now = new Date().toISOString();
    const version = { identity: f.identity, recordedAt: now, writer: f.writer };
    const prev = readRecord(sid, member);
    const sameTurn = !!prev && turnId !== null && prev.turnId === turnId && !nonEmpty(prev.spentAt);
    const versions = (sameTurn ? prev.versions.concat([version]) : [version]).slice(-MAX_VERSIONS);
    const rec = {
      recordId: sameTurn ? prev.recordId : crypto.randomBytes(16).toString("hex"),
      member, link, turnId, recordedAt: now, writer: f.writer, awaitsSentinel: f.awaitsSentinel === true, versions,
    };
    // A Stop block mark and the recovery cursor belong to the record, so a version appended in the
    // same turn keeps them.
    if (sameTurn) for (const k of CARRIED) if (prev[k] !== undefined) rec[k] = prev[k];
    if (nonEmpty(f.spentAt)) rec.spentAt = f.spentAt;
    return writeAtomic(recordPath(sid, member), rec) ? rec : null;
  }, null);
}

// markRecord(sid, member, recordId, fields) -> true when the record with this recordId now carries
// fields (only the CARRIED keys).
function markRecord(sid, member, recordId, fields) {
  if (!validKey(sid, member) || !nonEmpty(recordId)) return false;
  return underLock(sid, member, () => {
    const rec = readRecord(sid, member);
    if (!rec || rec.recordId !== recordId) return false;
    const add = {};
    for (const k of CARRIED) if (fields && fields[k] !== undefined) add[k] = fields[k];
    return writeAtomic(recordPath(sid, member), Object.assign({}, rec, add));
  }, false);
}

// spendLocked(sid, member, recordId, absent) -> under the lock: `absent` when no record with this
// recordId is on file, true when it is spent already or now carries spentAt, false otherwise.
function spendLocked(sid, member, recordId, absent) {
  if (!validKey(sid, member) || !nonEmpty(recordId)) return absent;
  return underLock(sid, member, () => {
    const rec = readRecord(sid, member);
    if (!rec || rec.recordId !== recordId) return absent;
    if (nonEmpty(rec.spentAt)) return true;
    return writeAtomic(recordPath(sid, member), Object.assign({}, rec, { spentAt: new Date().toISOString() }));
  }, false);
}

// spendRecord(sid, member, recordId) -> true when the record with this recordId now carries spentAt.
function spendRecord(sid, member, recordId) {
  return spendLocked(sid, member, recordId, false);
}

// spendBeforeConsume(sid, member, recordId) -> false only when the record with this recordId may be
// on file unspent: the spend failed, or the lock was not taken. A receipt consumed then could be
// formed again from it. No record with this recordId -> true (nothing to spend).
function spendBeforeConsume(sid, member, recordId) {
  return spendLocked(sid, member, recordId, true);
}

// hasPendingPresentation(sid) -> true while a presentation of the current member awaits its sentinel
// (#2935 S8): its unspent awaitsSentinel record of the current prompt turn that no continued receipt
// covers yet, or its receipt that still owes the continue (presentation-receipt owesContinue, the
// Stop guard's own condition). Other members never count: the Stop guard continues none of them.
// Reads files only — no spawn, no probe; never throws.
function hasPendingPresentation(sid) {
  try {
    if (!validSid(sid)) return false;
    const PM = require("./presentation-members");
    const PR = require("./presentation-receipt");
    const member = PM.currentMember(sid);
    if (!member || !RECORD_MEMBERS.includes(member)) return false;
    if (PR.owesContinue(sid, member)) return true;
    const turnId = currentTurnId(sid);
    const r = readRecord(sid, member);
    if (!r || turnId === null || r.turnId !== turnId || r.awaitsSentinel !== true || nonEmpty(r.spentAt)) return false;
    const step = PM.stepForMember(member);
    const rc = step ? PR.readReceipt(sid, step) : null;
    return !(rc && rc.ok && rc.receipt.recordId === r.recordId && PR.isContinued(rc.receipt));
  } catch (_) {
    return false;
  }
}

module.exports = {
  RECORD_MEMBERS, MAX_VERSIONS, recordPath, readRecord, writeRecord, markRecord, spendRecord, spendBeforeConsume,
  hasPendingPresentation,
};
