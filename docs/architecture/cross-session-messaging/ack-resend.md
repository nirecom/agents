# Ack, reply classification and resend (#3171)

Detail of [§6 Ack convention](../cross-session-messaging.md#6-ack-convention) and the PM contact of §7.
The procedure that runs these verbs is [skills/_shared/pm-pre-pr-contact.md](../../../skills/_shared/pm-pre-pr-contact.md), whose steps `bin/procedure-steps pm-pre-pr-contact` prints.

## Why

PMs answered a `[peer-msg v1]` request with hand-written acks: a shortened session id, `msg-id=` instead of `ack-of=`, a `[peer-msg v1]` line of their own, or free text.
`verify` then failed and every slip went to the user, although the PM had in fact answered.
The fix removes the hand-writing (the PM runs a command the request carries) and lets one CLI decide, from records, whether a slip deserves one resend or a user question.

## Ack verb and heading line

- `bin/peer-msg header --request <kind>:<id>` prints `ACK_COMMAND=`, a ready `bin/peer-msg ack --msg-id <id>` line; the sender puts it in the message right after the header.
- `bin/peer-msg ack` prints the `[peer-ack v1]` line of the calling session, so the id is never shortened or mistyped.
- For a review request (`plan-review`, `pr-review`) the command adds `--timing`, and `ack` prints a second line, `[peer-ack-heading v1] ack-of=<msg-id> heading=<duty heading>`.
  The heading is the h3 of `skills/_shared/pm-supervisor-duties.md` that `hooks/lib/pm-instructions/sections.js` maps to that timing.
  Why: a verdict reviewed against another duty heading is not the review the gate asked for (RR-5), and the plain ack line cannot say which heading was applied.
  The command arrives with the trigger's `--timing` filled in; the PM sets it to the heading actually applied before running it, otherwise the line only echoes the request.
- The PM writes objections or conditions from the line after the ack; the formats live in `hooks/lib/peer-msg.js`.

## Reply classification

`classifyReply` in `hooks/lib/peer-msg.js` gives every reply one reason and one class: `match`, `format`, `conflict` or `none`.
The precedence, highest first:

1. `match`: an ack of the msg-id from the expected session (and, for a review, the expected heading line; otherwise `heading-mismatch`, a format slip).
2. Conflicts, which never resend: `other-msg-id` (an explicit `ack-of` / `msg-id` / `reply-to-msg-id` naming another message), `third-party-session` (an explicit session that is neither the peer nor this session), `foreign-id` (a broken marker line carrying an unknown UUID), `peer-message` (a whole `[peer-msg v1]` header, i.e. a new message rather than a reply).
   Exception, checked after the three conflicts above: a reply whose first non-empty line is the peer's own header, with no other header line, and whose next non-empty line is a broken `[peer-ack` line naming this msg-id by `ack-of` / `msg-id` / `reply-to-msg-id` goes on to the format slips (`key-variant`), never to `match`.
   Why: the PM wrapped its ack in its own header by habit; a third-party header, text between the header and the ack, two headers or no ack line still mean a new message.
3. Format slips, which may resend once: `session-self` (the ack names this session), `key-variant` (a broken `[peer-ack` line), `own-format` (a broken `[peer-msg` line), `free-text`.
4. `no-reply`: an empty reply.

Why this order: a conflict means the reply may belong to another message or session, so resending could duplicate a decision; only a reply that is clearly about this message but badly formatted is worth asking again.
Only keyed ids count as explicit; a bare UUID in a plan path does not turn a reply into a conflict.
`verify` keeps the #2668 match rule unchanged and adds this reason as `REASON=`.

## Resend decision

`bin/peer-msg resend-decision` prints `DECISION=ok|resend|ask` with `REASON=` and `REPLY=`; a resend also prints the new `HEADER`, `MSG_ID`, `ACK_COMMAND` and, for a format slip, a fixed `NOTICE`.
The decision table is owned by [bin/peer-msg.d/resend-decision.js](../../../bin/peer-msg.d/resend-decision.js); this doc does not copy it.

- At most one resend per request key; a second slip is `ask` (`resend-cap`).
- A review kind never decides from the ack text alone: the recorded verdict decides (below). A verdict already recorded is `ok` even after a format slip; a match with no verdict yet is resent (`verdict-missing`).
- A verdict source that cannot be read is `ask` (`verdict-unknown`), never a guess. A review reads the verdict before acting on `heading-mismatch`, so an unreadable verdict is never resent.
- `ask` is the behaviour before #3171, so every unclear path falls back to it without regression.

## Verdict sources

Read only, by [bin/peer-msg.d/verdict-source.js](../../../bin/peer-msg.d/verdict-source.js):

- `plan-review:<audit run id>`: the supervisor state `audit.ledger` entry of that run; terminal with a verdict is present, armed is absent, anything else is unknown.
- `pr-review:<PR>-r<round>`: the pm-review record; a `source=pm` row of that round and `run_id=pr:<PR>` is present; a record with an unparsable line is unknown.

## Request record

- `peer_msg_requests` in the requesting session's workflow state, keyed `<kind>:<id>` (`pre-pr:<HEAD SHA>`, `plan-review:<run>`, `pr-review:<PR>-r<round>`), entry version 1: the msg-ids sent, the resend count and the last decision.
- Every write goes through the state lock (`updateTopLevel`); the resend count is re-read inside the lock, so two concurrent decisions resend once.
- Entries are never deleted, so redoing the same key cannot reset the resend cap; a new HEAD SHA is a new key, which is right because the content changed.
- No record, a future entry version or a stale msg-id is `ask`; the record is carried across session inheritance with the downstream entry winning.

## Remarks

`bin/peer-msg remarks --ack-file <path>` prints the PM's reply around the ack, for the PR body's `## PM remarks` section.
Why: an objection must reach the user without stopping the PR (user_verified and GA-1 are the backstop), but the raw reply carries the PM tag, signature, session ids, msg-ids and local paths, which must not land in a public PR body.
Text above the ack is kept as well as text below it, so an objection written before the ack line is not dropped.
The verb drops marker lines and message wrapper tags and replaces ids with `<id>` and local paths with `<path>`; repo-relative paths and URLs stay. Its output is stable when run through it again.
An unquoted path with spaces has no reliable end, so words that may belong to it are removed with it.
A home path (`C:\Users\<name>`, `/home/<name>`, also under `/mnt/<drive>` or `/cygdrive/<drive>`, or without a drive) goes with its prefix and up to three space-separated words after the user name, in any script.
What can still remain: a fourth such word, a user-name word that starts with hiragana (read as the sentence going on), and a lowercase word after a path outside a home directory (`D:\work\secret memo` leaves `memo`).
Not recognised as a home path: one under another root (`/export/home/<name>`, `//server/home/<name>`, `/Volumes/<disk>/Users/<name>`), `~<name>/`, and a drive-less lowercase `\users\<name>` or `/users/<name>` (often a URL route).

## Header fallback

When the self lookup of `header` fails with `not-in-list` (exit 5) or `agents-list-required` (exit 8) and replies to `from` are verified, the header uses `reply-kind=from`.
Why: the own-session line of ListAgents was seen to miss the session-name suffix, and refusing there blocked the request entirely although a `from` reply works.
