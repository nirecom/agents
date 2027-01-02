"use strict";
// hooks/lib/session-handover/local-record.js — what one session keeps about its own handover (#3334).
// <sid>.control/handover.json: compactions, hold_until (no offer below this count), armed_step (the step to wait for),
// offered_at, ready_at, asked (times the Stop hook asked for the stocktaking), as_downstream (the ticket id).

const { readSidecar, updateSidecar } = require("../control-sidecar");

const SUFFIX = "handover.json";

const read = (sid) => readSidecar(sid, SUFFIX) || {};
const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

// update(sid, fn) -> whether the patch that fn(record) returned was written; fn returning null writes nothing.
function update(sid, fn) {
  return updateSidecar(sid, SUFFIX, (cur) => {
    const patch = fn(cur);
    return patch ? { patch, result: true } : null;
  }) === true;
}

// countCompaction(sid) -> the record after one more compaction, or null when it could not be written.
function countCompaction(sid) {
  return updateSidecar(sid, SUFFIX, (cur) => {
    const patch = { compactions: count(cur.compactions) + 1 };
    return { patch, result: Object.assign({}, cur, patch) };
  });
}

// putOff(sid) -> whether the next compaction became the earliest time of the next offer.
function putOff(sid) {
  return update(sid, (cur) => ({
    hold_until: count(cur.compactions) + 1, armed_step: undefined, offered_at: undefined, ready_at: undefined, asked: undefined,
  }));
}

// recordOutcome(sid, {signal, outcome, ticketId}) — writes the one `session_handover` event of a review_tests signal
// into the state of sid; a compaction signal has none. Throws what appendEvents throws.
function recordOutcome(sid, { signal, outcome, ticketId }) {
  if (signal !== "review_tests") return;
  const io = require("../../workflow-state/state-io");
  // appendEvents would make a state for a session that has none.
  if (!io.readRawState(sid)) return;
  const id = ticketId || null;
  io.appendEvents(sid, (events) => (events.some((e) => e.kind === "session_handover" && e.ticket_id === id && e.outcome === outcome && e.signal === signal)
    ? [] : [{ kind: "session_handover", signal, outcome, ticket_id: id, provenance: "observed", origin: "session-handover" }]));
}

// giveUp(sid, {signal, outcome, ticketId}) — the handover is over without success: both records, whichever signal it was.
function giveUp(sid, o) {
  putOff(sid);
  recordOutcome(sid, o);
}

module.exports = { read, count, update, countCompaction, putOff, recordOutcome, giveUp };
