"use strict";
// hooks/lib/session-handover/settle.js — brings a failed handover back to the session-upstream (#3334). Every stage can
// be repeated, so whoever comes next finishes what a dead settler left. An established ticket is never touched.

const ticket = require("./ticket");
const local = require("./local-record");
const { liveEntry, waitStopped } = require("./stop-check");
const { launchOfSession } = require("../session-reservations/stage");
const { continueUpstream, slotFree, takeSlot } = require("./restart");

const STOP_MS = 30 * 1000;
// Written by the session-downstream before the first owner moves, so that a stop in between is seen.
const STAGE_REASSIGNING = "reassigning";

// recordFailure(id, nowMs) — tells the session-upstream's own record once; repeated, it would move hold_until again.
function recordFailure(id, nowMs) {
  const t = ticket.read(id);
  if (!t || t.status !== "cancelled" || t.post.upstream_told) return;
  local.giveUp(t.upstream.sid, { signal: t.signal, outcome: "failed", ticketId: id });
  ticket.update(id, (cur) => { cur.post.upstream_told = new Date(nowMs).toISOString(); });
}

// downstreamEnded(t, d) -> Promise<whether the session-downstream is out of the way>. One that has no known attach id
// cannot be stopped; its ticket is cancelled, so it cannot start to work either. One the user took back lives on.
async function downstreamEnded(t, d) {
  if (t.downstream.released) return true;
  const { sid } = t.downstream;
  const attachId = t.downstream.attach_id || (sid && (launchOfSession(sid) || {}).attach_id);
  if (!attachId) return true;
  const until = d.now() + STOP_MS;
  const list = await d.sessions();
  const alive = !Array.isArray(list) || !sid || liveEntry(list, sid, d.isPidAlive) !== null;
  if (alive) await d.stop(attachId);
  if (!sid) return true;
  return (await waitStopped({ sid, attachId, until }, d)).stopped;
}

async function restoreOwners(t, d) {
  if (![STAGE_REASSIGNING, ticket.STAGE_REASSIGNED].includes(t.stage)) return true;
  const way = { to: t.upstream.sid, from: t.downstream.sid, cwd: t.upstream.cwd };
  if (t.session_type === "pm") return (await d.pmUndo(way)).ok !== false;
  return (await d.retargetWip(way)).failed.length === 0;
}

async function bringBack(t, d) {
  if (!await downstreamEnded(t, d)) return false;
  return restoreOwners(t, d);
}

// settle(id, {reason}, deps) -> Promise<{ok, reason}>. ok: nothing is left for a later Stop.
async function settle(id, o, deps) {
  const d = deps || require("./deps").defaults();
  ticket.cancel(id, { reason: o && o.reason, nowMs: d.now() });
  const t = ticket.read(id);
  if (!t) return { ok: false, reason: "ticket-unreadable" };
  if (t.status === "issued") return { ok: false, reason: "ticket-locked" };
  if (t.status === "established") ticket.closeMarker(id);
  if (!ticket.hasMarker(id)) return { ok: true, reason: t.status };
  // With the tries used up the next Stop shows the command to run by hand; one a moment ago is not repeated yet.
  if (!slotFree(t, d.now())) return { ok: false, reason: "tried-a-moment-ago" };
  let back = false;
  try { back = await bringBack(t, d); } catch { /* counted as a failed try below */ }
  try { recordFailure(id, d.now()); } catch { /* the next Stop of the session-upstream writes it */ }
  if (!back) {
    takeSlot(id, d.now());
    return { ok: false, reason: "not-brought-back" };
  }
  ticket.update(id, (cur) => { cur.post.brought_back = new Date(d.now()).toISOString(); });
  const r = await continueUpstream(id, d);
  return { ok: r.done, reason: r.reason };
}

module.exports = { STAGE_REASSIGNING, recordFailure, settle };
