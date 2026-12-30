"use strict";
// The PM duties continuation queue (#3056 p3): the lines a hook output had to cut wait in
// <sid>.control/pm-duties-continuation.json until the periodic reinject hands them out, one chunk per event.
// Every read-modify-write runs under withStateLock; a lock that cannot be taken changes nothing (fail-closed),
// so the caller falls back to the pointer line instead of announcing a continuation that never comes.

const fs = require("fs");
const crypto = require("crypto");
const { sidecarPath, readSidecar, writeSidecar } = require("../control-sidecar");
const { withStateLock } = require("../supervisor-state-writer/lock");

const FILE = "pm-duties-continuation.json";
const MODES = Object.freeze(["replace", "append"]);

// pathOf(sid) -> the sidecar path for writing, or null (invalid sid, refused control dir).
function pathOf(sid) {
  try {
    return sidecarPath(sid, FILE, { forWrite: true });
  } catch (_) {
    return null;
  }
}

// queueOf(sid) -> the stored record when it has the v1 shape, else null.
function queueOf(sid) {
  const q = readSidecar(sid, FILE);
  return q && q.v === 1 && Array.isArray(q.chunks) ? q : null;
}

// record(chunks, delivered, slotted, tags) -> a fresh v1 record; slotted false marks chunks no slot printed (never
// skipped). tags (one per chunk, R2) is kept only when some chunk has one.
function record(chunks, delivered, slotted, tags) {
  const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
  const r = { v: 1, id, made_at: new Date().toISOString(), delivered: delivered || {}, chunks };
  if (tags.some(Boolean)) r.tags = tags;
  return slotted === false ? Object.assign(r, { slotted: false }) : r;
}

// tagsOf(q) -> one tag (or null) per waiting chunk; a record written before R2 has none.
function tagsOf(q) {
  const t = Array.isArray(q.tags) ? q.tags : [];
  return q.chunks.map((_, i) => t[i] || null);
}

// withTags(q, chunks, tags) -> q holding chunks, with tags only when some chunk has one.
function withTags(q, chunks, tags) {
  const next = Object.assign({}, q, { chunks });
  delete next.tags;
  return tags.some(Boolean) ? Object.assign(next, { tags }) : next;
}

// enqueue(sid, chunks, {mode, delivered, slotted, tag, deadlineAt}) -> {ok:true} | {ok:false, reason}. replace drops the waiting
// chunks; append adds after them. delivered ({pmKey, current_since}) names the PM state the chunks were cut from.
// tag ({kind:"duties"|"level-notice", level}) marks every chunk of this call, for the drain-time role match (R2).
function enqueue(sid, chunks, opts) {
  const o = opts || {};
  const mode = o.mode || "replace";
  if (!MODES.includes(mode)) return { ok: false, reason: `unknown mode ${mode}` };
  const list = (Array.isArray(chunks) ? chunks : []).filter((c) => typeof c === "string" && c !== "");
  const tags = list.map(() => (o.tag && typeof o.tag === "object" ? o.tag : null));
  const p = pathOf(sid);
  if (p === null) return { ok: false, reason: "no-sidecar-path" };
  try {
    const r = withStateLock(p, () => {
      const old = mode === "append" ? queueOf(sid) : null;
      const next = old ? withTags(old, old.chunks.concat(list), tagsOf(old).concat(tags)) : record(list, o.delivered, o.slotted, tags);
      return writeSidecar(sid, FILE, next) ? { ok: true } : { ok: false, reason: "write-failed" };
    }, { deadlineAt: o.deadlineAt });
    return r === undefined ? { ok: false, reason: "lock-busy" } : r;
  } catch (e) {
    return { ok: false, reason: `enqueue-failed: ${e && e.message}` };
  }
}

// consume(sid, {skip}) -> the first waiting chunk (taken off the queue), or null: empty queue, no lock, any failure.
// skip(chunk, q) -> true drops a chunk already delivered elsewhere (a slot's part, #3056 p3 S1-6) on the way.
function consume(sid, opts) {
  const skip = opts && typeof opts.skip === "function" ? opts.skip : () => false;
  const p = pathOf(sid);
  if (p === null || !fs.existsSync(p)) return null;
  try {
    const r = withStateLock(p, () => {
      const q = queueOf(sid);
      if (!q) return null;
      let i = 0;
      while (i < q.chunks.length && skip(q.chunks[i], q)) i += 1;
      const tags = tagsOf(q);
      if (i >= q.chunks.length) {
        if (i > 0) writeSidecar(sid, FILE, withTags(q, [], []));
        return null;
      }
      return writeSidecar(sid, FILE, withTags(q, q.chunks.slice(i + 1), tags.slice(i + 1))) ? q.chunks[i] : null;
    });
    return typeof r === "string" ? r : null;
  } catch (_) {
    return null;
  }
}

// retain(sid, keep) -> true when the waiting chunks for which keep(chunk, tag) is false are dropped (with their tags)
// under the lock; false on no lock or any failure.
function retain(sid, keep) {
  const p = pathOf(sid);
  if (p === null || !fs.existsSync(p)) return false;
  try {
    return withStateLock(p, () => {
      const q = queueOf(sid);
      if (!q) return false;
      const tags = tagsOf(q);
      const idx = q.chunks.map((_, i) => i).filter((i) => keep(q.chunks[i], tags[i]));
      if (idx.length === q.chunks.length) return true;
      return writeSidecar(sid, FILE, withTags(q, idx.map((i) => q.chunks[i]), idx.map((i) => tags[i])));
    }) === true;
  } catch (_) {
    return false;
  }
}

// clear(sid, {deadlineAt}) -> true when no queue is left behind (a /clear or a role change drops the stale rest).
function clear(sid, opts) {
  const p = pathOf(sid);
  if (p === null) return false;
  if (!fs.existsSync(p)) return true;
  try {
    return withStateLock(p, () => { fs.unlinkSync(p); return true; }, { deadlineAt: opts && opts.deadlineAt }) === true;
  } catch (_) {
    return false;
  }
}

module.exports = { FILE, enqueue, consume, clear, retain, queueOf, tagsOf };
