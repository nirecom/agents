"use strict";
// Brings the reservations up to date with the live sessions (#3380). The census uses only the counts; a writer holding
// the lock also stores the records. Both call settle, so a count never differs from what the next write leaves.

const { isSpawn, isFixer, isLive } = require("./record");
const { stageNow } = require("./stage");
const { sessionHolding, ownedByLive } = require("./running");

// restorable(prior, others, {live, nowMs}) -> the QCD fixer reservations of a dropped launch that go back to the file.
// live null: the live sessions are unknown, so nothing speaks against a reservation.
function restorable(prior, others, { live, nowMs }) {
  return prior.filter((p) => {
    if (!isLive(p, nowMs) || others.some((r) => isFixer(r) && r.issue === p.issue)) return false;
    const held = live && sessionHolding([p.issue], live);
    return !(held && held.status === "running");
  });
}

// settleSpawn(record, live, nowMs) -> {kept: record | null, slots, prior: the reservations to put back, sessionId}.
function settleSpawn(record, live, nowMs) {
  const { spawn } = record;
  const { stage, id, sessionId } = stageNow(record, live, nowMs);
  const withSpawn = (part) => Object.assign({}, record, { spawn: Object.assign({}, spawn, part) });
  const kept = id && !spawn.short_id ? withSpawn({ short_id: id }) : record;
  switch (stage) {
    case "launching": return { kept, slots: Math.max(spawn.weight, spawn.prior.length), prior: [], sessionId };
    case "held": return { kept, slots: spawn.weight, prior: [], sessionId };
    case "uninitialized": return { kept: spawn.prior.length ? withSpawn({ short_id: id, prior: [] }) : kept, slots: spawn.weight, prior: [], sessionId };
    case "expired": return { kept: null, slots: 0, prior: spawn.prior, sessionId };
    default: return { kept: null, slots: 0, prior: [], sessionId };
  }
}

// settleClaimed(record, live) -> {kept, slots}: kept while the claimer lives and is not closed, whatever expires_at says.
function settleClaimed(record, live) {
  const k = live.get(record.claimed_by);
  if (!k || k.kind === "closed") return { kept: null, slots: 0, prior: [] };
  const uninitialized = k.kind === null || k.kind === "pending";
  return { kept: record, slots: uninitialized ? 1 : 0, prior: [], sessionId: record.claimed_by };
}

function settleOne(record, live, nowMs) {
  if (isSpawn(record)) return settleSpawn(record, live, nowMs);
  if (record.claimed_by) return settleClaimed(record, live);
  if (!isLive(record, nowMs)) return { kept: null, slots: 0, prior: [] };
  return { kept: record, slots: ownedByLive(record.issue, live) ? 0 : 1, prior: [] };
}

// settle(records, {live, nowMs}) -> {records, changed, reserved, linked, consumedIds}. reserved: the slots the records
// still hold. linked: the live sessions a kept record stands for. consumedIds: the claimed records that are gone.
function settle(records, o) {
  const settled = records.map((r) => settleOne(r, o.live, o.nowMs));
  const kept = settled.map((s) => s.kept).filter(Boolean);
  const out = [];
  let reserved = 0;
  for (const s of settled) {
    reserved += s.slots;
    if (s.kept) out.push(s.kept);
    if (s.prior.length === 0) continue;
    const back = restorable(s.prior, [...kept, ...out], o);
    reserved += back.length;
    out.push(...back);
  }
  return {
    records: out,
    changed: out.length !== records.length || out.some((r, i) => r !== records[i]),
    reserved,
    linked: new Set(settled.filter((s) => s.kept && s.sessionId).map((s) => s.sessionId)),
    consumedIds: records.filter((r, i) => r.claimed_by && !settled[i].kept).map((r) => r.id),
  };
}

module.exports = { settle, restorable };
