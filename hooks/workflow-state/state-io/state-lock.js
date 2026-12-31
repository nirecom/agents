"use strict";

// Advisory cross-process lock for a single workflow state file (#1733).
//
// The lock is an O_EXCL-created sidecar file `<statefile>.lock` holding
// `{ pid, host, at, token }`. Every mutation of the state file must happen inside
// `withStateLock`, so a reader/writer pair from two processes can never
// interleave a read-modify-write. The token fences a holder that stalled past
// STALE_MS (#3119): assertLockOwnedAt refuses its writes, and its release leaves
// the successor's lock in place.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

// A lock older than this is considered abandoned regardless of what its
// payload says. PID reuse means `process.kill(pid, 0)` can report "live" for a
// completely unrelated process that happens to have inherited the recorded pid
// after 30s, so pid liveness alone can never expire a lock — the mtime bound is
// the backstop that guarantees forward progress.
const STALE_MS = 30000;
const DEFAULT_TIMEOUT_MS = 3000;
const MIN_BACKOFF_MS = 5;
const MAX_BACKOFF_MS = 25;
const MAX_REACQUIRE = 2;
// Delete-pending clears as soon as the reader closes its handle; a longer EPERM is not that.
const EPERM_RETRY_MS = 500;

class StateLockTimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = "StateLockTimeoutError";
  }
}

class StateLockLostError extends Error {
  constructor(message) {
    super(message);
    this.name = "StateLockLostError";
  }
}

// Per-process re-entrancy: resolved lock path -> { depth, token }. A nested
// `withStateLock` for the same state file reuses the already-held lock instead
// of self-deadlocking on its own O_EXCL file.
const heldLocks = new Map();

function sleepSync(ms) {
  const view = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(view, 0, 0, ms);
}

function backoffMs() {
  return MIN_BACKOFF_MS + Math.floor(Math.random() * (MAX_BACKOFF_MS - MIN_BACKOFF_MS));
}

function lockPathFor(sessionId) {
  // Lazy require: core.js depends on this module for writeState.
  const { getStatePath } = require("./core");
  return getStatePath(sessionId) + ".lock";
}

function parseLockPayload(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed;
}

// Identity of the on-disk lock file, or null when it is gone.
function lockSnapshot(lockPath) {
  try {
    const stat = fs.statSync(lockPath);
    const text = fs.readFileSync(lockPath, "utf8");
    return { ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size, text };
  } catch (e) {
    return null;
  }
}

function sameSnapshot(a, b) {
  return (
    a !== null && b !== null &&
    a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.size === b.size && a.text === b.text
  );
}

// Returns { reason, snapshot } when the on-disk lock may be taken over, else null.
// `snapshot` is the identity the judgment was made on, so the caller can refuse
// to unlink a lock that another process recreated after the judgment.
function staleReason(lockPath) {
  const snapshot = lockSnapshot(lockPath);
  if (!snapshot) return { reason: "vanished", snapshot: null };
  if (Date.now() - snapshot.mtimeMs > STALE_MS) return { reason: "age", snapshot };

  const payload = parseLockPayload(snapshot.text);
  if (!payload) return null;
  if (typeof payload.host !== "string" || payload.host !== os.hostname()) return null;
  if (typeof payload.pid !== "number" || !Number.isInteger(payload.pid) || payload.pid <= 0) return null;
  try {
    process.kill(payload.pid, 0);
  } catch (e) {
    if (e && e.code === "ESRCH") return { reason: "dead-pid", snapshot };
  }
  return null;
}

// acquire(lockPath, timeoutMs, deadlineAt) -> the token written into the lock. deadlineAt (absolute ms, optional)
// bounds the wait on top of timeoutMs, sleeps included; one attempt is made even when it has passed (#3380).
function acquire(lockPath, timeoutMs, deadlineAt) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const bounded = Number.isFinite(deadlineAt);
  const deadline = bounded ? Math.min(Date.now() + timeoutMs, deadlineAt) : Date.now() + timeoutMs;
  const backoff = () => sleepSync(bounded ? Math.max(1, Math.min(backoffMs(), deadline - Date.now())) : backoffMs());
  const timedOut = () => new StateLockTimeoutError(
    `timed out ${bounded ? "at the caller's deadline" : `after ${timeoutMs}ms`} waiting for workflow state lock: ${lockPath}`
  );
  const token = crypto.randomUUID();
  const payload = JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString(), token });
  let epermDeadline = null;
  for (;;) {
    let fd;
    try {
      fd = fs.openSync(lockPath, "wx");
    } catch (e) {
      // Windows: a lock unlinked while another process still reads it stays delete-pending, and
      // O_EXCL open fails with EPERM until the last handle closes; a persistent EPERM still surfaces.
      if (e && e.code === "EPERM" && process.platform === "win32") {
        if (epermDeadline === null) epermDeadline = Math.min(deadline, Date.now() + EPERM_RETRY_MS);
        if (Date.now() < epermDeadline) {
          backoff();
          continue;
        }
        if (bounded && Date.now() >= deadline) throw timedOut();
      }
      if (!e || e.code !== "EEXIST") throw e;
      fd = null;
    }
    epermDeadline = null;
    if (fd !== null) {
      try {
        fs.writeSync(fd, payload);
      } finally {
        fs.closeSync(fd);
      }
      return token;
    }
    const stale = staleReason(lockPath);
    if (stale) {
      // A vanished lock was released by its holder: unlinking would delete a successor's live lock.
      // Residual window: a reclaim between the re-check and unlinkSync; closing it needs an atomic compare-and-unlink fs lacks.
      if (stale.reason !== "vanished" && sameSnapshot(stale.snapshot, lockSnapshot(lockPath))) {
        try {
          fs.unlinkSync(lockPath);
        } catch (e) {
          /* another process reclaimed it first */
        }
      }
    }
    // Checked and backed off on every path: a lock that keeps reading as vanished, or a stale one
    // that will not unlink, must neither spin forever nor burn the CPU until the deadline.
    if (Date.now() >= deadline) throw timedOut();
    backoff();
  }
}

// withStateLock(sessionId, fn, {timeoutMs, deadlineAt}) -> fn's return value; deadlineAt also bounds the re-takes.
// The lock is always released, including when `fn` throws.
function withStateLock(sessionId, fn, opts = {}) {
  const lockPath = lockPathFor(sessionId);
  const entry = heldLocks.get(lockPath);
  if (entry !== undefined) {
    entry.depth += 1;
    try {
      return fn();
    } finally {
      entry.depth -= 1;
      if (entry.depth <= 0) heldLocks.delete(lockPath);
    }
  }

  const timeoutMs =
    typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  let held = lockPath;
  let token = acquire(held, timeoutMs, opts.deadlineAt);
  // --- BEGIN temporary: ~/.claude/projects/workflow -> ~/.workflow-state migration added 2026-10-04 ---
  // deletion-condition: remove when bin/state-dir-relocation remaining exits 0 (no session with a <sid>.json or <sid>.control left in the legacy dir, any sid shape); also delete the relocate call in bin/session-close-complete.js; review by 2027-01-04
  // A relocation that committed while we waited moves the state: re-take the lock at the new path.
  for (let retry = 0; ; retry++) {
    const now = lockPathFor(sessionId);
    if (now === held) break;
    releaseLockFile(held, token);
    if (retry >= MAX_REACQUIRE) {
      throw new StateLockTimeoutError(`workflow state lock moved more than ${MAX_REACQUIRE} times: ${now}`);
    }
    held = now;
    token = acquire(held, timeoutMs, opts.deadlineAt);
  }
  // --- END temporary: ~/.claude/projects/workflow -> ~/.workflow-state migration ---
  heldLocks.set(held, { depth: 1, token });
  try {
    return fn();
  } finally {
    heldLocks.delete(held);
    releaseLockFile(held, token);
  }
}

const tokenOnDisk = (lockPath) => {
  try {
    const payload = parseLockPayload(fs.readFileSync(lockPath, "utf8"));
    return payload ? payload.token : undefined;
  } catch (e) {
    return undefined;
  }
};

// Unlinks only a lock that still carries this holder's token: a successor's lock stays.
function releaseLockFile(lockPath, token) {
  if (tokenOnDisk(lockPath) !== token) return;
  try {
    fs.unlinkSync(lockPath);
  } catch (e) {
    /* already reclaimed */
  }
}

// Throws StateLockLostError when this process holds lockPath but the file no longer carries its
// token (taken over after STALE_MS, or gone). A path this process does not hold is not checked.
function assertLockOwnedAt(lockPath) {
  const entry = heldLocks.get(lockPath);
  if (entry === undefined) return;
  if (tokenOnDisk(lockPath) !== entry.token) {
    throw new StateLockLostError(`workflow state lock was taken over by another holder: ${lockPath}`);
  }
}

const assertLockOwned = (sessionId) => assertLockOwnedAt(lockPathFor(sessionId));

// --- BEGIN temporary: ~/.claude/projects/workflow -> ~/.workflow-state migration added 2026-10-04 ---
// deletion-condition: remove when bin/state-dir-relocation remaining exits 0 (no session with a <sid>.json or <sid>.control left in the legacy dir, any sid shape); also delete the relocate call in bin/session-close-complete.js; review by 2027-01-04
// withStateLockAt(lockPath, fn, opts): the relocation takes the new-root lock before its
// commit makes lockPathFor() resolve there. Registered for re-entrancy like withStateLock.
function withStateLockAt(lockPath, fn, opts = {}) {
  const timeoutMs =
    typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  if (heldLocks.has(lockPath)) throw new Error(`state lock already held: ${lockPath}`);
  const token = acquire(lockPath, timeoutMs);
  heldLocks.set(lockPath, { depth: 1, token });
  try {
    return fn();
  } finally {
    heldLocks.delete(lockPath);
    releaseLockFile(lockPath, token);
  }
}
// --- END temporary: ~/.claude/projects/workflow -> ~/.workflow-state migration ---

const anyHeld = () => heldLocks.size > 0;

module.exports = {
  withStateLock, withStateLockAt, assertLockOwned, assertLockOwnedAt,
  StateLockTimeoutError, StateLockLostError, STALE_MS, anyHeld,
};
