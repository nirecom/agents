"use strict";
// Owner-checked locks of the cron jobs on one PC (#3383): <file> holds {pid, start_ms, uptime_ms, token, at}.
// Only an owner that owner-liveness proves dead is replaced; a lock that cannot be read is left alone and named.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { withLock } = require("../jsonl-rotating-log");
const { ownerLiveness } = require("../owner-liveness");
const { selfStartTimeMs } = require("../process-start-time");

const STEAL_WAIT_MS = 2000;

function readLock(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
    return e.code === "ENOENT" ? null : { raw: null, holder: null };
  }
  try {
    const v = JSON.parse(raw);
    return { raw, holder: v && typeof v === "object" && typeof v.token === "string" ? v : null };
  } catch (_) {
    return { raw, holder: null };
  }
}

// create(file, mine) -> true when this process made the file; the content is whole before the name appears.
function create(file, mine) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(mine);
  const tmp = `${file}.${mine.token}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.linkSync(tmp, file);
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  // A file system without hard links.
  try {
    fs.writeFileSync(file, text, { flag: "wx" });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

// replaceDead(file, raw, mine) -> true when the dead owner's file (still raw) was replaced; one process at a time.
function replaceDead(file, raw, mine) {
  return withLock(`${file}.steal`, { maxWaitMs: STEAL_WAIT_MS }, () => {
    const cur = readLock(file);
    if (cur && cur.raw !== raw) return false;
    if (cur) fs.unlinkSync(file);
    return create(file, mine);
  });
}

function releaser(file, token) {
  return () => {
    const cur = readLock(file);
    if (cur && cur.holder && cur.holder.token === token) fs.rmSync(file, { force: true });
  };
}

const refused = (holder, reason) => ({ ok: false, release: () => {}, holder, reason });

// tryAcquire(file, {ownerLiveness}) -> {ok, release, holder, reason}; one attempt, never waits for the holder.
function tryAcquire(file, deps = {}) {
  const liveness = deps.ownerLiveness || ownerLiveness;
  const name = path.basename(file);
  const mine = {
    pid: process.pid, start_ms: selfStartTimeMs(), uptime_ms: os.uptime() * 1000,
    token: crypto.randomUUID(), at: new Date().toISOString(),
  };
  const taken = () => ({ ok: true, release: releaser(file, mine.token), holder: mine, reason: null });
  try {
    if (create(file, mine)) return taken();
    const cur = readLock(file);
    if (cur === null) return refused(null, `${name} was released just now; try again`);
    if (cur.holder === null) return refused(null, `${name} cannot be read; remove ${file} when no cron job is running`);
    const says = liveness(cur.holder);
    if (says === "dead" && replaceDead(file, cur.raw, mine)) return taken();
    const now = readLock(file);
    const holder = (now && now.holder) || cur.holder;
    return refused(holder, `${name} is held by pid ${holder.pid} since ${holder.at} (owner ${says})`);
  } catch (e) {
    return refused(null, `${name} cannot be taken: ${e.code || e.message}`);
  }
}

// acquire(file, {waitMs, pollMs}, deps) -> tryAcquire's result, retried until waitMs has passed.
async function acquire(file, { waitMs = 0, pollMs = 100 } = {}, deps = {}) {
  const until = Date.now() + waitMs;
  for (;;) {
    const got = tryAcquire(file, deps);
    const left = until - Date.now();
    if (got.ok || left <= 0) return got;
    await new Promise((done) => { setTimeout(done, Math.max(1, Math.min(pollMs, left))); });
  }
}

module.exports = { tryAcquire, acquire };
