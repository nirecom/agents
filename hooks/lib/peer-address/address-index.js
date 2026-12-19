"use strict";
// The peer address index (#3056 p3 R1): the latest sid that recorded an address, whatever the SessionStart source.
//   <state root>/peer-address-index/<sha256(address)[0..32]>.json {sid, address, at}
// The resolver stops a sid whose own address record is older than another sid's index entry (a session that ended).

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function fileFor(address) {
  const key = crypto.createHash("sha256").update(String(address)).digest("hex").slice(0, 32);
  return path.join(require("../../workflow-state/state-io/state-root").getStateRoot(), "peer-address-index", `${key}.json`);
}

// writeIndex({address, sid, now}) -> true when written; fail-open (false) on any error.
function writeIndex(o) {
  if (!o || typeof o.address !== "string" || o.address === "" || !o.sid) return false;
  try {
    const p = fileFor(o.address);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ sid: o.sid, address: o.address, at: new Date(o.now).toISOString() }), "utf8");
    fs.renameSync(tmp, p);
    return true;
  } catch (_) {
    return false;
  }
}

function readIndex(address) {
  if (typeof address !== "string" || address === "") return null;
  try {
    const v = JSON.parse(fs.readFileSync(fileFor(address), "utf8"));
    return v && typeof v.sid === "string" && v.address === address && typeof v.at === "string" ? v : null;
  } catch (_) {
    return null;
  }
}

module.exports = { writeIndex, readIndex };
