"use strict";
// hooks/stop-session-handover/sweep.js — what the Stop of any session does for the handovers of others (#3334): start the
// settler for a failed one that nobody finished. It never waits, and an unreadable ticket is passed over.

const ticket = require("../lib/session-handover/ticket");
const { inTime, openTickets } = require("../lib/session-handover/pending");
const { MAX_RESTARTS, slotFree, reasonText, manualCommand } = require("../lib/session-handover/restart");
const { sessions } = require("../lib/session-handover/stop-check");

// The last try may still wait for its session to answer.
const LAST_TRY_MS = 2 * 60 * 1000;

function nameOf(sid) {
  const list = sessions();
  const entry = Array.isArray(list) ? list.find((e) => e.sessionId === sid && e.name) : null;
  return entry ? `${entry.name} (${sid.slice(0, 8)})` : sid.slice(0, 8);
}

function sendSettler(t, relay) {
  try { relay({ kind: "settle", ticketId: t.ticket_id }); } catch { /* the next Stop tries again */ }
}

// look(t, d) -> the message about one open ticket, or null.
function look(t, d) {
  const nowMs = d.now();
  if (t.status === "issued") {
    if (inTime(t, nowMs)) return null;
    sendSettler(t, d.relay);
    return `[session-handover] The handover of session ${nameOf(t.upstream.sid)} failed: ${reasonText("deadline-passed")}. That session is being restarted.`;
  }
  if (t.status === "established") ticket.closeMarker(t.ticket_id);
  else if (slotFree(t, nowMs)) sendSettler(t, d.relay);
  else if (t.restart.count >= MAX_RESTARTS && !(nowMs - Date.parse(t.restart.last_at) < LAST_TRY_MS)) {
    ticket.closeMarker(t.ticket_id);
    if (t.restart.done_at) return null;
    return `[session-handover] Session ${nameOf(t.upstream.sid)} could not be restarted after a failed handover (${reasonText(t.reason)}). Check with \`claude agents\` that it has ended, then run this command, adding no other flag:\n${manualCommand(t)}`;
  }
  return null;
}

// sweep(sid, {now, relay}) -> [message]. Tickets of sid itself are left to own-signal.js.
function sweep(sid, d) {
  return openTickets({ nowMs: d.now() }).filter((t) => t.upstream.sid !== sid).map((t) => {
    try { return look(t, d); } catch { return null; }
  }).filter(Boolean);
}

module.exports = { sweep };
