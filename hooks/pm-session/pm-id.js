"use strict";
// The PM id (#3205): pm- plus 10 base32 lower-case characters, drawn from crypto.randomBytes.
// Call newPmId inside the PM lock. A candidate is drawn again when it equals (case-insensitive) any id, PM name,
// legacy tag, unmigrated tag / retired tag / rename_pending of a PM state in any state root, or an id
// reserved earlier in the same run; PM_ID_ATTEMPTS collisions in a row throw PmIdExhausted.

const crypto = require("crypto");
const { PM_ID_RE } = require("./schema");

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const PM_ID_ATTEMPTS = 16;

class PmIdExhausted extends Error {
  constructor() {
    super(`pm-id-exhausted: ${PM_ID_ATTEMPTS} drawn PM ids in a row collided with an existing value; retry`);
    this.reason = "pm-id-exhausted";
  }
}

function drawPmId() {
  let s = "pm-";
  for (const b of crypto.randomBytes(10)) s += ALPHABET[b & 31];
  return s;
}

// newPmId({entries?, used?, reserved?}) -> a fresh PM id. used: a Set of lower-case values already taken
// (scan.usedValues); without it the values come from entries, or a fresh raw listing.
function newPmId(opts) {
  const o = opts || {};
  const scan = require("./scan");
  const used = o.used || scan.usedValues(o.entries || scan.listPmFilesRaw());
  const reserved = new Set([...(o.reserved || [])].map((v) => String(v).toLowerCase()));
  for (let i = 0; i < PM_ID_ATTEMPTS; i++) {
    const id = drawPmId();
    if (!used.has(id) && !reserved.has(id)) return id;
  }
  throw new PmIdExhausted();
}

module.exports = { PM_ID_RE, PM_ID_ATTEMPTS, PmIdExhausted, newPmId };
