"use strict";
// Stage (0) of the peer resolver (#3056 p3): the session's own messaging address and its session epoch.
//   <sid>.control/peer-address.json {sid, address, at} — address is "uds:<socket>" with exactly one uds: prefix.
//   <sid>.control/peer-epoch.json   {at, source}       — the latest SessionStart (compact included).
// Only the session's own SessionStart hook writes them; the messaging token is never read here.

const { readSidecar, writeSidecar } = require("../control-sidecar");

const ADDRESS_FILE = "peer-address.json";
const EPOCH_FILE = "peer-epoch.json";
const UDS = "uds:";

// addressOf(socket) -> "uds:<socket>" (never "uds:uds:..."), or null for an empty value.
function addressOf(socket) {
  if (typeof socket !== "string" || socket.trim() === "") return null;
  const s = socket.trim();
  return s.startsWith(UDS) ? s : `${UDS}${s}`;
}

function writeAddress(sid, socket, now) {
  const address = addressOf(socket);
  if (!address) return false;
  return writeSidecar(sid, ADDRESS_FILE, { sid, address, at: new Date(now).toISOString() });
}

function writeEpoch(sid, source, now) {
  return writeSidecar(sid, EPOCH_FILE, { at: new Date(now).toISOString(), source: String(source || "unknown") });
}

function readAddress(sid) {
  const v = readSidecar(sid, ADDRESS_FILE);
  return v && v.sid === sid && typeof v.address === "string" ? v : null;
}

function readEpoch(sid) {
  const v = readSidecar(sid, EPOCH_FILE);
  return v && typeof v.at === "string" ? v : null;
}

module.exports = { ADDRESS_FILE, EPOCH_FILE, addressOf, writeAddress, writeEpoch, readAddress, readEpoch };
