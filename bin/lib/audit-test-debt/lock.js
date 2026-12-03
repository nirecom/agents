"use strict";
// bin/lib/audit-test-debt/lock.js — the per-node run lock of the test debt audit (#2488). The lock file
// holds {pid, startedAt}. A live holder means a run is in progress; a dead holder is stale and is never
// taken over: only an explicit release (--release-lock) removes it, so a crashed run is always seen.
const fs = require("node:fs");
const path = require("node:path");

// isAlive(pid) — signal 0 probes without killing; EPERM means the pid exists under another user.
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// readHolder(lockPath) -> {pid, startedAt} | null (absent); an unreadable lock reads as a dead holder.
function readHolder(lockPath) {
  let text;
  try { text = fs.readFileSync(lockPath, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const h = JSON.parse(text);
    if (Number.isInteger(h.pid) && h.pid > 0) return { pid: h.pid, startedAt: String(h.startedAt || "") };
  } catch { /* corrupt: falls through to the dead holder below */ }
  return { pid: 0, startedAt: "" };
}

const aliveOf = (opts) => (opts && opts.isAlive) || isAlive;

function acquire(lockPath, { pid = process.pid, now = () => new Date(), isAlive: probe } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    fs.writeFileSync(lockPath, JSON.stringify({ pid, startedAt: now().toISOString() }) + "\n", { flag: "wx" });
    return { acquired: true };
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const holder = readHolder(lockPath) || { pid: 0, startedAt: "" };
  const live = holder.pid > 0 && aliveOf({ isAlive: probe })(holder.pid);
  return { acquired: false, reason: live ? "running" : "stale", holder };
}

// release(lockPath, {isAlive}) — removes a dead holder's lock; throws while the holder lives.
function release(lockPath, opts = {}) {
  const holder = readHolder(lockPath);
  if (holder === null) return false;
  if (holder.pid > 0 && aliveOf(opts)(holder.pid)) {
    throw new Error(`audit-test-debt: the lock holder (pid ${holder.pid}) is still running`);
  }
  fs.rmSync(lockPath, { force: true });
  return true;
}

// releaseOwn(lockPath, pid) — the end of this run: removes the lock only while pid still holds it.
function releaseOwn(lockPath, pid = process.pid) {
  const holder = readHolder(lockPath);
  if (holder && holder.pid === pid) fs.rmSync(lockPath, { force: true });
}

module.exports = { acquire, release, releaseOwn, isAlive };
