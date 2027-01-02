"use strict";
// bin/lib/session-handover/stages.js — the stages a ticket passes (#3334): issued -> copying -> copied -> stopped ->
// reassigning -> reassigned. Only the session-downstream moves it on.

const ticket = require("../../../hooks/lib/session-handover/ticket");
const { STAGE_REASSIGNING } = require("../../../hooks/lib/session-handover/settle");

const STAGES = Object.freeze(["issued", "copying", "copied", "stopped", STAGE_REASSIGNING, ticket.STAGE_REASSIGNED]);

// advance(id, to, nowMs, fn?) -> whether the ticket went from the stage before `to` to it: issued still, and in time.
// fn(ticket) adds what this stage learned.
function advance(id, to, nowMs, fn) {
  return ticket.update(id, (t) => {
    if (t.status !== "issued" || nowMs > Date.parse(t.deadlines.established) || t.stage !== STAGES[STAGES.indexOf(to) - 1]) return false;
    t.stage = to;
    if (fn) fn(t);
    return true;
  }) !== null;
}

module.exports = { STAGE_COPIED: "copied", STAGE_REASSIGNING, advance };
