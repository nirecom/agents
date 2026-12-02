"use strict";
// peer-msg timer --msg-id <uuid> --seconds <N> — waits N s, then names the msg-id.

const C = require("./common");
const TIMER_MAX_SECONDS = 86400;

function timer(argv) {
  const o = C.flags(argv, ["--msg-id", "--seconds"]);
  if (typeof o === "string") return C.usage(o);
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return C.usage("--msg-id must be a UUID");
  const s = o["--seconds"] || "";
  if (!/^[1-9][0-9]*$/.test(s) || Number(s) > TIMER_MAX_SECONDS) return C.usage(`--seconds must be 1..${TIMER_MAX_SECONDS}`);
  setTimeout(() => process.stdout.write(`PEER_MSG_TIMER_EXPIRED msg-id=${o["--msg-id"]} seconds=${s}\n`), Number(s) * 1000);
  return 0;
}

module.exports = { timer };
