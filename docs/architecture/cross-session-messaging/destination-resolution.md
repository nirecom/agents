# Destination resolution — how `find-peer` maps a session id to a SendMessage destination

Split from [../cross-session-messaging.md](../cross-session-messaging.md) (§5, §9). That file owns the
`find-peer` contract and the ack; this file owns which destination a session id resolves to and the
observations behind that choice.

## 1. Destination branch

`DESTINATION_KIND` is decided by verification (b) alone (§3), never by whether a title is applied.
The result is a constant in `bin/find-peer.d/destination-policy.js`, with the observed Claude
Code version in a comment.

1. SendMessage accepts a session id: `DESTINATION=<session id>`; no ListAgents file is used.
2. Otherwise, it accepts `[ref]` and the list maps `[ref]` to a session id without the name:
   return that `[ref]` from the list.
3. Otherwise, it accepts names only: resolve the actual name from the list. Only this branch
   depends on the session name.
4. None works: not implemented; the gap is recorded on the issue and split off.

Branches 1 and 2 ignore names, so `/rename` cannot break them.

## 2. Name match (branch 3)

Why: the name is matched by its session-name suffix alone, and a name over Claude Code's length
limit lost that suffix (#3203). Claude Code itself records each session's current name, so that
record is read first and the suffix is the fallback.

- Claude Code sessions entry: `<Claude config dir>/sessions/*.json`, each with `sessionId`, `name` and
  `updatedAt`; the Claude config dir is `CLAUDE_CONFIG_DIR` when set, else `~/.claude`
  (`hooks/lib/claude-config-dir.js`). The shared reader `hooks/lib/claude-sessions.js` (also used by the
  QCD-KPI session census) reads only regular `.json` files directly in that dir; any other file there is
  never opened. `bin/find-peer.d/sessions-entry.js` is its adapter for those three fields.
- Entry match: the newest entry of the target id gives its name. Exactly one list row with that name
  resolves, with `MATCHED_BY=entry`. Two or more rows, or newest entries that disagree on the name,
  is `ambiguous`. No row with that name, or no entry for the id, falls back to the suffix match.
- Unavailable: a sessions dir that is missing or unreadable is "unavailable" and the suffix match
  runs alone. The entry format belongs to Claude Code, not to this repo, so a format change degrades
  to the suffix match instead of failing.
- Suffix match: a list row is a candidate when its name ends with `SESSION_NAME_SUFFIX_RE` and the 8
  characters equal the first 8 of the target id. One candidate resolves with `MATCHED_BY=suffix`,
  zero is `not-in-list`, two or more is `ambiguous`. A name without the suffix is never a candidate,
  even when its title text matches.
- `MATCHED_BY=entry|suffix` follows `DESTINATION_KIND=name` on success; other kinds print no
  `MATCHED_BY`.
- `HINT=` follows a kind `name` failure with the way out: for `not-in-list`, `/rename` that session
  with the output of `bin/session-name`, or send to its ref instead; for an entry `ambiguous`,
  `/rename` one of those sessions to a name ending in the suffix.

After a resume that changes the session id, the WIP holder and the name suffix may still carry
the old id; `/resume-session --from` moves the WIP holder ([../wip-signaling.md](../wip-signaling.md)),
and an ack mismatch exposes what is left. The suffix only narrows the match: with v7 session ids the
first 8 characters change roughly every 65 seconds, so the full-id ack is what confirms delivery.

## 3. Reply rule

A receiver replies to the DESTINATION that `find-peer --session <from-session>` prints now; when that
lookup fails, it sends to the header's `from`. The header's `reply-to` is only the sender's name at send
time: a rename, a restart, or a PM level change (`[PM]` ↔ `[PML2]`, #3056) since then makes it stale. It never
guesses from a similar name. The model reads this rule in the PM session duties (`skills/_shared/pm-supervisor-duties.md`).

## 4. Verification observations

Verification (a) and (b) ran on a real session on 2026-11-09; the full note is a comment on issue #2668.

### Claude Code version

2.1.319 (VS Code extension).

### Verification (a) — title applied

The hook recorded `last_emitted`, but the title shown on screen did not change. The cause is not
identified, so the title is still renamed by hand; `find-peer` and the ack stay the primary path.

### Verification (a) — default name vs title name

ListAgents names a session by its title. A session never titled shows its default name.

### Verification (b) — accepted destination shape

Observed 2026-11-09 (Claude Code 2.1.319), with the bracketed session-name suffix of that time
(` [xxxxxxxx]`): sending the bare title `PROBE-2668 [4845aca2]` to a peer was refused as unreachable,
because the trailing bracket is read as a `[ref]`. Sending
`PROBE-2668 [4845aca2] [ba91da]` (title plus the ListAgents ref) was delivered. Addressing one's own
session that way is refused ("also addresses this session"). The destination kind is therefore `name`,
the destination is `<title> [<ref6>]`, and a session id resolves through the session name (§2).
Because a trailing bracket collides with the ListAgents `[ref]`, the suffix moved to the
unbracketed ` sid-xxxxxxxx` form ([../cross-session-messaging.md](../cross-session-messaging.md) §2).

### Verification (b) — reply to `from` and ListAgents output format

A ListAgents row reads `<name> [<ref 6 hex>]  ·  <kind>  ·  <state>  ·  …`, the bracket being the
ListAgents ref; no session id is listed.
A reply addressed to an incoming message's `from` attribute arrived end to end: a peer answered a ping
with `pong`, and this session replied to that message's `from` (`uds:\\.\pipe\LOCAL\cc-msg-…`) with
no name involved (`FROM_REPLY_VERIFIED` is true). Whether the peer then read that reply is not observed.

The dump opens with the own-session line `This session is <name> [<ref6>] — <clause>`, followed by
`Peer sessions (N):` and the rows. The name is unquoted (it never starts with `"`) and may contain spaces,
brackets and the session-name suffix ` sid-xxxxxxxx`; the separator is the last ` [<ref6>] — ` (the
ListAgents ref), because the clause holds no `[…]`. The older form `This session is "<name>" [<ref6>].`
is still accepted. The real line was captured in a PM session.
The own session appears only on that first line, never as a row, so `agents-list.js` reads it to resolve a
`--session self` lookup. A `This session is` line matching neither form is not skipped: the parse fails
with `agents-list-unparsable` (exit 2), so a format change surfaces at its cause instead of as
`not-in-list`. Only `Peer sessions (N):` is skipped as a header. A name matched by neither the sessions
entry nor the suffix stays `not-in-list`; since #2941 the issue-title hook names every PM session with
the suffix.
A `header` self lookup failing with exit 5 or 8 falls back to `reply-kind=from` while `from` is verified (#3171).

### Title reflection: minimal hook and known upstream bugs

A minimal `sessionTitle` hook changed the shown title, while the repo's real hook did not visibly do so;
the repo-side cause is still unidentified. Related open reports in anthropics/claude-code: #99335, #107722,
#104749, #104362, #104154, #108052 (closed: #48868, #86607). Titles are not reliable, yet the
current destination kind `name` depends on the session name being applied (§1, branch 3); the sessions
entry (§2) records a hand `/rename` too, and a hand `/rename` with the suffix restores the fallback.
