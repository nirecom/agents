"use strict";
// Which handover tickets a session is a party of right now (#3334). Unreadable tickets count as none; nothing throws.

const ticket = require("./ticket");

const inTime = (t, nowMs) => nowMs <= Date.parse(t.deadlines.established);

// openTickets({nowMs}) -> the readable tickets that still have a marker, settled or not.
function openTickets(o) {
  try {
    return ticket.openIds(o).map(ticket.read).filter(Boolean);
  } catch {
    return [];
  }
}

const isPending = (t, nowMs) => t.status === "issued" && inTime(t, nowMs);

// pendingTicketOf(sid, nowMs) -> the issued ticket within its time limit whose session-upstream is sid, or null.
const pendingTicketOf = (sid, nowMs) => openTickets({ nowMs }).find((t) => t.upstream.sid === sid && isPending(t, nowMs)) || null;

// pendingAsDownstream(sid, nowMs) -> the same for the session-downstream: until it is established it may not work.
const pendingAsDownstream = (sid, nowMs) => openTickets({ nowMs }).find((t) => t.downstream.sid === sid && isPending(t, nowMs)) || null;

module.exports = { inTime, openTickets, pendingTicketOf, pendingAsDownstream };
