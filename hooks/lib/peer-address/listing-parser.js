"use strict";
// The ListAgents dump (#2668, moved here by #3056 p3 so hooks and bin share one parser).
// Observed real row (2026-11-09): "  <name> [<ref6hex>]  ·  <kind>  ·  <state>  ·  ..." — no session id is listed.
// Observed real own row: "This session is <name> [<ref6hex>] — <clause without brackets>" (name unquoted); the quoted form is older.
// The older placeholder "- [<ref>] <name>[ session=<id>]" is still accepted (test fixtures).

const LEGACY_ENTRY_RE = /^- \[([^\]\s]+)\] (.+?)(?: session=([A-Za-z0-9_-]+))?$/;
const LISTING_ENTRY_RE = /^\s+(\S.*?) \[([0-9a-f]{6})\]\s+·\s+(.+)$/;
const OWN_SESSION_QUOTED_RE = /^This session is "(.+)" \[([0-9a-f]{6})\]\.?$/;
const OWN_SESSION_RE = /^This session is (?!")(.+) \[([0-9a-f]{6})\] — [^[\]]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

// The "Subagents (N):" section lists this session's own subagents (no peer, rows in another shape): its
// indented lines are skipped (#2942); the first non-indented line ends it and is read as usual.
const SUBAGENTS_HEADING_RE = /^Subagents \(\d+\):?$/;
// A long dump is cut off with one whole line "(… <n> more not shown — <how to page>)" (observed 2026-12-19, #3056 p3).
const TRUNCATION_RE = /^\(… \d+ more not shown — .+\)$/;

// ownRowOf(line) -> {name, ref} of a "This session is ..." line, or null.
function ownRowOf(line) {
  const own = line.match(OWN_SESSION_QUOTED_RE) || line.match(OWN_SESSION_RE);
  return own ? { name: own[1], ref: own[2] } : null;
}

// parseAgentsList(text) -> [{ref, name, sessionId|null, state|null, own?}], or null when any non-blank line outside
// the Subagents section is not an entry (an unknown line in Peer sessions still fails, never skips).
// state is the row's third column ("idle", "busy", ...); own marks the own-session header line.
// A dump with the truncation line returns its rows with truncated: true set on the array.
function parseAgentsList(text) {
  const entries = [];
  let inSubagents = false;
  let truncated = false;
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "") continue;
    if (CONTROL_RE.test(line)) return null;
    if (SUBAGENTS_HEADING_RE.test(line)) { inSubagents = true; continue; }
    if (inSubagents && /^\s/.test(line)) continue;
    inSubagents = false;
    const legacy = line.match(LEGACY_ENTRY_RE);
    if (legacy) {
      entries.push({ ref: legacy[1], name: legacy[2], sessionId: legacy[3] || null, state: null });
      continue;
    }
    const real = line.match(LISTING_ENTRY_RE);
    if (!real) {
      // The own session is listed only on this header line, never as a row; a --session self lookup needs it.
      const own = ownRowOf(line);
      if (own) { entries.push({ ref: own.ref, name: own.name, sessionId: null, state: null, own: true }); continue; }
      if (/^Peer sessions \(/.test(line)) continue; // count header
      if (TRUNCATION_RE.test(line)) { truncated = true; continue; }
      return null; // includes an unreadable "This session is ..." line: fail, never skip
    }
    const cols = real[3].split("·").map((c) => c.trim());
    entries.push({ ref: real[2], name: real[1], sessionId: null, state: cols[1] || null });
  }
  if (truncated) entries.truncated = true;
  return entries;
}

// ownRow(text) -> {name, ref} of the own-session line of a dump, or null when the dump is unreadable or has none.
function ownRow(text) {
  const entries = parseAgentsList(text);
  const own = entries ? entries.find((e) => e.own) : null;
  return own ? { name: own.name, ref: own.ref } : null;
}

module.exports = { parseAgentsList, ownRow, ownRowOf };
