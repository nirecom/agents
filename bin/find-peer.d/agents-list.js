"use strict";
// The ListAgents dump given through --agents-file, and the destination it maps a session id to (#2668).
// The parser and the name matching live in hooks/lib/peer-address/ (#3056 p3); this file re-exports them and keeps
// resolveFromList for the "ref" kind and for callers that predate the staged resolver.

const path = require("path");
const PA = path.join(__dirname, "..", "..", "hooks", "lib", "peer-address");
const { parseAgentsList } = require(path.join(PA, "listing-parser"));
const M = require(path.join(PA, "name-match"));

// resolveFromList(entries, kind, sid, sessions) -> {destination, matchedBy?} | {code, reason, hint?}. Only "ref"
// and "name" read a list. "name" tries the sessions entry first (sessions: its entries, or "unavailable"), then
// the suffix. Its destination is "<name> [<ref6>]": a bare name was refused as unreachable (observed
// 2026-11-09), so the harness [ref] is always appended.
function resolveFromList(entries, kind, sid, sessions) {
  if (kind === "name") return M.byEntry(entries, sid, sessions) || M.bySuffix(entries, sid);
  const hits = entries.filter((e) => e.sessionId === sid).map((e) => e.ref);
  if (hits.length === 0) return { code: 5, reason: "not-in-list" };
  if (hits.length > 1) return { code: 6, reason: "ambiguous" };
  return { destination: hits[0] };
}

module.exports = { parseAgentsList, resolveFromList, nameMatches: M.nameMatches, NOT_IN_LIST_HINT: M.NOT_IN_LIST_HINT, AMBIGUOUS_HINT: M.AMBIGUOUS_HINT };
