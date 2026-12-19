"use strict";
// readRecords(sid, caller) -> the records argument of resolve() (#3056 p3): the target's address record and the
// address index entry of that address, session epoch and ref ledger, and the caller's pending probes with the answers recorded so far. Never throws.

const A = require("./address-record");
const I = require("./address-index");
const L = require("./ref-ledger");
const P = require("./probe");

function readRecords(sid, caller) {
  const safe = (f) => { try { return f(); } catch (_) { return null; } };
  const pending = caller ? safe(() => P.readPending(caller)) || [] : [];
  const address = safe(() => A.readAddress(sid));
  return {
    address,
    addressIndex: address ? safe(() => I.readIndex(address.address)) : null,
    epoch: safe(() => A.readEpoch(sid)),
    ledger: safe(() => L.readLedger(sid)),
    probe: { pending, answers: safe(() => P.readAnswers(pending.map((p) => p.nonce))) || {} },
  };
}

module.exports = { readRecords };
