#!/usr/bin/env node
"use strict";
// Claude Code PostToolUse hook, matcher ListAgents (#3056 p3 S6): writes the own row's [ref] of the listing into this
// session's peer ref ledger (stage 1 of hooks/lib/peer-address.js). tool_response is the observed object
// {listing, sections, notes} or a plain string. An unreadable listing writes nothing. Fail-open: prints nothing.

function main() {
  const r = require("./lib/read-stdin").readHookInput();
  if (r.kind !== "ok" || r.input.tool_name !== "ListAgents") return;
  require("./lib/peer-address/ref-ledger").recordFrom(r.input.session_id, r.input.tool_response, Date.now());
}

try {
  main();
} catch (_e) { /* fail-open: print nothing */ }
