"use strict";
// What slot k of pm-duties-slot.js printed (#3056 p3 S1-4, S1-6): <sid>.control/pm-duties-delivered-<k>.json
// {digest, at, epoch?}. Slot k is its only writer; the drain reads every k to skip a queued part a slot already
// printed in the same event, so the part does not reach the context twice.
//   write(sid, k, {digest?, epoch?}) -> true on success; a field left out keeps its stored value.
//   read(sid, k) -> the stored mark, or null.
//   skipper(sid) -> (chunk, q) => true for a part chunk whose digest a slot marked near the queue's made_at.

const fs = require("fs");
const path = require("path");
const { sidecarPath, readSidecar, writeSidecar, toMillis } = require("../control-sidecar");
const { digestOfChunk } = require("./parts");

const PREFIX = "pm-duties-delivered-";
const MARK_RE = /^pm-duties-delivered-(\d+)\.json$/;
// The slots and the body hook run in one event; a mark farther than this from the queue's made_at is another event's.
const SAME_EVENT_MS = 60 * 1000;

const fileOf = (k) => `${PREFIX}${k}.json`;

function read(sid, k) {
  return readSidecar(sid, fileOf(k));
}

function write(sid, k, o) {
  const old = read(sid, k) || {};
  const next = { digest: old.digest || null, at: old.at || null };
  if (old.epoch) next.epoch = old.epoch;
  if (o && typeof o.digest === "string") Object.assign(next, { digest: o.digest, at: new Date().toISOString() });
  if (o && typeof o.epoch === "string") next.epoch = o.epoch;
  return writeSidecar(sid, fileOf(k), next);
}

// marksOf(sid) -> every stored mark of sid's slots.
function marksOf(sid) {
  let dir = null;
  try {
    const p = sidecarPath(sid, fileOf(1));
    dir = p ? path.dirname(p) : null;
  } catch (_) {
    dir = null;
  }
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => MARK_RE.test(f)).map((f) => readSidecar(sid, f)).filter(Boolean);
}

function skipper(sid) {
  let digests = null;
  return (chunk, q) => {
    if (q && q.slotted === false) return false;
    const d = digestOfChunk(chunk);
    if (d === null) return false;
    if (digests === null) {
      const made = toMillis(q && q.made_at);
      digests = new Set(marksOf(sid).filter((m) => made !== null && toMillis(m.at) !== null && Math.abs(toMillis(m.at) - made) <= SAME_EVENT_MS).map((m) => m.digest));
    }
    return digests.has(d);
  };
}

module.exports = { read, write, skipper, SAME_EVENT_MS };
