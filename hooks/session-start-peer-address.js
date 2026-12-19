#!/usr/bin/env node
"use strict";
// Claude Code SessionStart hook (every source, compact included; #3056 p3 S6): writes this session's peer address
// record from CLAUDE_CODE_MESSAGING_SOCKET (stage 0 of hooks/lib/peer-address.js) and its session epoch, which bounds
// the peer ref ledger, plus the address index entry of that address (R1). The messaging token is never read.
// No socket: no address record and no index. Fail-open: prints nothing.

function main() {
  const r = require("./lib/read-stdin").readHookInput();
  if (r.kind !== "ok") return;
  const sid = r.input.session_id;
  const A = require("./lib/peer-address/address-record");
  const now = Date.now();
  A.writeEpoch(sid, r.input.source, now);
  if (A.writeAddress(sid, process.env.CLAUDE_CODE_MESSAGING_SOCKET, now)) {
    require("./lib/peer-address/address-index").writeIndex({ address: A.addressOf(process.env.CLAUDE_CODE_MESSAGING_SOCKET), sid, now });
  }
}

try {
  main();
} catch (_e) { /* fail-open: print nothing */ }
