"use strict";
// Stage (1) of the peer resolver (#3056 p3): the peer ref ledger, <sid>.control/peer-ref.json {ref, at} — the own
// row's [ref] as the session's last ListAgents showed it. Valid only when written after the session epoch.

const { readSidecar, writeSidecar } = require("../control-sidecar");
const { ownRow } = require("./listing-parser");

const LEDGER_FILE = "peer-ref.json";

// listingTextOf(response) -> the dump text of a ListAgents tool_response (an object {listing, ...} or a string).
function listingTextOf(response) {
  if (typeof response === "string") return response;
  if (response && typeof response.listing === "string") return response.listing;
  return null;
}

// recordFrom(sid, response, now) -> true when the own row was read and written; false otherwise (nothing written).
function recordFrom(sid, response, now) {
  const text = listingTextOf(response);
  const own = text === null ? null : ownRow(text);
  if (!own) return false;
  return writeSidecar(sid, LEDGER_FILE, { ref: own.ref, at: new Date(now).toISOString() });
}

function readLedger(sid) {
  const v = readSidecar(sid, LEDGER_FILE);
  return v && typeof v.ref === "string" && typeof v.at === "string" ? v : null;
}

module.exports = { LEDGER_FILE, listingTextOf, recordFrom, readLedger };
