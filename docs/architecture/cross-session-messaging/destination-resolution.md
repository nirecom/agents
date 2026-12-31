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

## 2a. Staged resolution (#3056)

Why: a name is not unique (two sessions can carry the same title), and the name changes on every PM
level change, so kind `name` resolves through records that do not depend on the name first. The
resolver is the pure function `hooks/lib/peer-address/resolve.js`; `bin/find-peer.d/staged.js` prints it.
Before any stage, an ended session stops (R1): when the address index of the target's address names
another sid recorded after the target's own address record, the resolver returns `superseded`, whatever
`STAGE0_ENABLED` and `--failed` say. `find-peer` exits 6 with `STOP_REASON=superseded`,
`SUPERSEDED_BY=<newer sid>` and a `USER_NOTICE` naming both sids; nothing is sent. The index
(`<state root>/peer-address-index/<sha256(address) first 32 hex>.json`, `{sid, address, at}`) is part of
the peer address record: every SessionStart that writes the address record overwrites it. A `/clear`
gives the same socket a new sid, so the old sid's later-stage matches (ledger, suffix) would reach the new one.
The first stage that names exactly one peer wins and prints `DESTINATION_STAGE=<n>`:

| Stage | Source | Condition |
|---|---|---|
| 0 | peer address record | `STAGE0_ENABLED`, stage 0 not in `--failed`, the target wrote its socket address |
| 1 | peer ref ledger | the ref was recorded after the target's session epoch, and exactly one row has it |
| 2 | sessions entry (§2) | exactly one row has the entry's name, and the list is not truncated; `MATCHED_BY=entry` |
| 3 | probe | `PROBE_ENABLED`, two or more other rows share the entry's name |
| 4 | session-name suffix (§2) | exactly one suffix candidate; `MATCHED_BY=suffix` |
| 5 | stop | `REASON` / `STOP_REASON` from stage 2 (`ambiguous`) or stage 4 (`not-in-list`) |

- Records: the SessionStart hook `session-start-peer-address.js` writes the peer address record
  (`peer-address.json`, `uds:` + `CLAUDE_CODE_MESSAGING_SOCKET`) and the session epoch
  (`peer-epoch.json`, rewritten at every SessionStart, compact included); the PostToolUse hook
  `post-tool-use-peer-ref.js` writes the peer ref ledger (`peer-ref.json`) from the own-session line of
  each ListAgents result. Both hooks fail open; `hooks/lib/peer-address/` owns the formats.
- Truncated list: a long ListAgents result ends in one whole line `(… <n> more not shown — …)`. The parser
  skips only that exact line and marks the list truncated (any other unknown line still makes it
  unparsable), so the ledger is still written from the own-session line. On a truncated list stage 2
  never decides, because the same name may sit on a later page as another session; stages 0, 1, 3
  and 4 are tied to the sid and stay. When nothing decides, `find-peer` exits 6 with
  `STOP_REASON=list-truncated` and a `HINT` (nothing was sent; have the peer run ListAgents, or name
  the destination explicitly); an entry `ambiguous` keeps its own reason. Paging with `cursor` is out of scope.
- Send failure: stage 0 also prints `NEXT_ON_SEND_FAILURE`, the same `find-peer` with `--failed 0`.
  The caller runs it when SendMessage fails and sends to its `DESTINATION`; when that also fails or
  `STOP_REASON` prints, it stops and reports `REASON`. `--failed` takes only `0`.
- Reply kind: a header built on a stage 0 destination carries `reply-kind=address`.
- Probe: with a caller session other than the target, stage 3 exits 3 with `PROBE_COUNT`,
  `PROBE_TO_<i>` and `PROBE_TEXT_<i>` (`[peer-probe v1] <nonce>`) for each idle candidate. The
  receiving session's issue-title hook records which session got the nonce, without a model turn
  and without any reinject. A prompt counts as a probe only when its whole body is that one
  line, so the caller sends it bare, never with a `[peer-msg v1]` header or surrounding text.
  The caller sends each probe, runs ListAgents again and reruns with
  `--probe-wait`; the candidate whose answer names the target wins. Safeguards: a probe is pending
  for 60 s (`PROBE_TTL_MS`), a candidate with a live pending probe is never probed again, only idle
  rows are probed, and `--probe-wait` never sends new probes (it stops with `probe-unanswered`).
  Without a caller session no probe is sent and the stage-5 stop stands.
- Exit for policy: `hooks/lib/peer-address/policy.js` owns `STAGE0_ENABLED`, `PROBE_ENABLED`
  (with the Claude Code version each was observed on), `DESTINATION_KIND` and `FROM_REPLY_VERIFIED`;
  setting a flag to false drops that stage without code changes.

## 3. Reply rule

A receiver replies to the DESTINATION that `find-peer --session <from-session>` prints now, following
`NEXT_ON_SEND_FAILURE` when that send fails (§2a); when that lookup fails, it sends to the header's `from`,
except on `STOP_REASON=superseded`: the sender's session has ended, so it sends nothing and reports to the user. The header's `reply-to` is only the sender's name at send
time: a rename, a restart, or a PM level change (`[PM]` ↔ `[PML2]`, #3056) since then makes it stale. It never
guesses from a similar name. The model reads this rule in the PM session duties (`skills/_shared/pm-supervisor-duties.md`).

`bin/peer-msg prepare-reply` applies this rule for the receiver (#3331):

- Its `NEXT` and `NEXT_ON_SEND_FAILURE` are `prepare-reply --only destination` commands that carry the received
  arguments, so a probe or a failed send resumes the destination part alone, without a second ack or issue read.
- `FALLBACK` is the `--from` address. It is printed only when the lookup itself failed: never on a stop, on
  waiting probes, on an unusable ListAgents file, or after `--failed 0`.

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
