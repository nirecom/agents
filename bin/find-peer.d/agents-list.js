"use strict";
// The ListAgents dump given through --agents-file, and the destination it maps a session id to.
// Observed real row (verification (b), 2026-11-09): "  <name> [<ref6hex>]  ·  <kind>  ·  <state>  ·  ..."
// — no session id is listed, so kind "name" maps a session id to a listed name through the Claude Code
// sessions entry (./sessions-entry.js) first and the " sid-xxxxxxxx" name suffix second (#3203).
// Observed real own row: "This session is <name> [<ref6hex>] — <clause without brackets>" (name unquoted); the quoted form is older.
// The older placeholder "- [<ref>] <name>[ session=<id>]" is still accepted (test fixtures).

const path = require("path");
const { SESSION_NAME_SUFFIX_RE } = require(path.join(__dirname, "..", "..", "hooks", "lib", "session-name"));

const LEGACY_ENTRY_RE = /^- \[([^\]\s]+)\] (.+?)(?: session=([A-Za-z0-9_-]+))?$/;
const LISTING_ENTRY_RE = /^\s+(\S.*?) \[([0-9a-f]{6})\]\s+·\s+.+$/;
const OWN_SESSION_QUOTED_RE = /^This session is "(.+)" \[([0-9a-f]{6})\]\.?$/;
const OWN_SESSION_RE = /^This session is (?!")(.+) \[([0-9a-f]{6})\] — [^[\]]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

// The "Subagents (N):" section lists this session's own subagents (no peer, rows in another shape): its
// indented lines are skipped (#2942); the first non-indented line ends it and is read as usual.
const SUBAGENTS_HEADING_RE = /^Subagents \(\d+\):?$/;

// parseAgentsList(text) -> [{ref, name, sessionId|null}], or null when any non-blank line outside the
// Subagents section is not an entry (an unknown line in Peer sessions still fails, never skips).
function parseAgentsList(text) {
  const entries = [];
  let inSubagents = false;
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "") continue;
    if (CONTROL_RE.test(line)) return null;
    if (SUBAGENTS_HEADING_RE.test(line)) { inSubagents = true; continue; }
    if (inSubagents && /^\s/.test(line)) continue;
    inSubagents = false;
    const legacy = line.match(LEGACY_ENTRY_RE);
    if (legacy) {
      entries.push({ ref: legacy[1], name: legacy[2], sessionId: legacy[3] || null });
      continue;
    }
    const real = line.match(LISTING_ENTRY_RE);
    if (!real) {
      // The own session is listed only on this header line, never as a row; a --session self lookup needs it.
      const own = line.match(OWN_SESSION_QUOTED_RE) || line.match(OWN_SESSION_RE);
      if (own) { entries.push({ ref: own[2], name: own[1], sessionId: null }); continue; }
      if (/^Peer sessions \(/.test(line)) continue; // count header
      return null; // includes an unreadable "This session is ..." line: fail, never skip
    }
    entries.push({ ref: real[2], name: real[1], sessionId: null });
  }
  return entries;
}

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

const one = (hits, extra) => (hits.length === 1 ? Object.assign({ destination: hits[0] }, extra) : null);

// byEntry(entries, sid, sessions) -> {destination, matchedBy:"entry"} | {code:6, ...} | null (fall back to the suffix).
// The newest sessions entry of sid gives the name; it resolves only when that name is listed exactly once.
function byEntry(entries, sid, sessions) {
  if (!Array.isArray(sessions)) return null;
  const own = sessions.filter((s) => s && s.sessionId === sid);
  if (own.length === 0) return null;
  const top = Math.max(...own.map((s) => s.updatedAt));
  const names = [...new Set(own.filter((s) => s.updatedAt === top).map((s) => s.name))];
  if (names.length > 1) return { code: 6, reason: "ambiguous", hint: AMBIGUOUS_HINT };
  const hits = entries.filter((e) => e.name === names[0]).map((e) => `${e.name} [${e.ref}]`);
  if (hits.length > 1) return { code: 6, reason: "ambiguous", hint: AMBIGUOUS_HINT };
  return one(hits, { matchedBy: "entry" });
}

// resolveFromList(entries, kind, sid, sessions) -> {destination, matchedBy?} | {code, reason, hint?}. Only "ref"
// and "name" read a list. "name" tries the sessions entry first (sessions: its entries, or "unavailable"), then
// the suffix. Its destination is "<name> [<ref6>]": a bare name was refused as unreachable (observed
// 2026-11-09, with the then " [xxxxxxxx]" suffix read as a [ref]), so the harness [ref] is always appended.
function resolveFromList(entries, kind, sid, sessions) {
  if (kind === "name") {
    const viaEntry = byEntry(entries, sid, sessions);
    if (viaEntry) return viaEntry;
  }
  const hits = kind === "ref"
    ? entries.filter((e) => e.sessionId === sid).map((e) => e.ref)
    : entries.filter((e) => nameMatches(e.name, sid)).map((e) => `${e.name} [${e.ref}]`);
  if (hits.length === 0) return Object.assign({ code: 5, reason: "not-in-list" }, kind === "name" ? { hint: NOT_IN_LIST_HINT } : {});
  if (hits.length > 1) return Object.assign({ code: 6, reason: "ambiguous" }, kind === "name" ? { hint: AMBIGUOUS_HINT } : {});
  return one(hits, kind === "name" ? { matchedBy: "suffix" } : {});
}

module.exports = { parseAgentsList, resolveFromList, nameMatches, NOT_IN_LIST_HINT, AMBIGUOUS_HINT };
