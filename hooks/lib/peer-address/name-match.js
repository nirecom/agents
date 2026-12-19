"use strict";
// Name matching of a session id against ListAgents rows (#3203, moved here by #3056 p3 so the resolver and
// bin/find-peer share it): the newest Claude Code sessions entry first, the " sid-xxxxxxxx" name suffix second.

const { SESSION_NAME_SUFFIX_RE } = require("../session-name");

// nameMatches(name, sid) — the name ends in " sid-xxxxxxxx" carrying the first 8 hex digits of sid;
// the retired " [xxxxxxxx]" form is not matched (#2941).
function nameMatches(name, sid) {
  const m = SESSION_NAME_SUFFIX_RE.exec(name);
  return Boolean(m) && m[1] === sid.slice(0, 8).toLowerCase();
}

// The HINT= line of a kind "name" not-in-list: no sessions entry named a listed row and no row carries the suffix.
const NOT_IN_LIST_HINT = "the peer's session name is not in the list by its sessions entry, and no listed name ends in its \" sid-xxxxxxxx\" suffix "
  + "(a manual name, or a session on another machine); in that session, /rename it with the output of bin/session-name, or send to its ref instead.";
// The HINT= line of a kind "name" ambiguous, found through the sessions entry or by the suffix.
const AMBIGUOUS_HINT = "the peer's session name is not unique in the list (or its newest sessions entries disagree); "
  + "/rename one of those sessions to a name ending in \" sid-xxxxxxxx\" (the output of bin/session-name), then retry.";

const destOf = (e) => `${e.name} [${e.ref}]`;
const one = (hits, extra) => (hits.length === 1 ? Object.assign({ destination: hits[0] }, extra) : null);

// entryNames(sid, sessions) -> the names of sid's newest sessions entries ([] when there is none).
function entryNames(sid, sessions) {
  if (!Array.isArray(sessions)) return [];
  const own = sessions.filter((s) => s && s.sessionId === sid);
  if (own.length === 0) return [];
  const top = Math.max(...own.map((s) => s.updatedAt));
  return [...new Set(own.filter((s) => s.updatedAt === top).map((s) => s.name))];
}

// byEntry(entries, sid, sessions) -> {destination, matchedBy:"entry"} | {code:6, ...} | null (fall back to the suffix).
// The newest sessions entry of sid gives the name; it resolves only when that name is listed exactly once.
function byEntry(entries, sid, sessions) {
  const names = entryNames(sid, sessions);
  if (names.length === 0) return null;
  if (names.length > 1) return { code: 6, reason: "ambiguous", hint: AMBIGUOUS_HINT };
  const hits = entries.filter((e) => e.name === names[0]).map(destOf);
  if (hits.length > 1) return { code: 6, reason: "ambiguous", hint: AMBIGUOUS_HINT };
  return one(hits, { matchedBy: "entry" });
}

// bySuffix(entries, sid) -> {destination, matchedBy:"suffix"} | {code:5|6, reason, hint}.
function bySuffix(entries, sid) {
  const hits = entries.filter((e) => nameMatches(e.name, sid)).map(destOf);
  if (hits.length === 0) return { code: 5, reason: "not-in-list", hint: NOT_IN_LIST_HINT };
  if (hits.length > 1) return { code: 6, reason: "ambiguous", hint: AMBIGUOUS_HINT };
  return one(hits, { matchedBy: "suffix" });
}

module.exports = { nameMatches, entryNames, byEntry, bySuffix, destOf, NOT_IN_LIST_HINT, AMBIGUOUS_HINT };
