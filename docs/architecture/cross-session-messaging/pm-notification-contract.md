# PM Notification Contract

What a workflow session tells its PM, and how the PM learns from it what was delivered (#2944).
The notification points and who records them: [cross-session-messaging.md §8](../cross-session-messaging.md#8-pm-notification-points).
What the PM does with the answers: [start-and-delivery-check.md](../../../skills/_shared/pm-supervisor-duties/start-and-delivery-check.md).

## Why a notification names its PR

An issue's state does not say whether a PR was delivered: an issue can stay open after one of its PRs merges, and it can be closed without any.
Judging a merge by the issue's state threw away the notification of every PR that left its issue open.
So a `merge` note names its PR and is judged by the state of that PR.

## Note and mailbox entry

A note lives in the state of the session that records it; a mailbox entry is the copy a PM reads later.
Both carry the same optional fields, so the PM gets the same content either way.

| Field | Content |
|---|---|
| `pr` | `{repo, number}` of a GitHub PR, plus `url` for a GitLab MR |
| `summary` | Lines for the PR, the title, the delivery result and the Next Tasks, at most 1200 characters |

- An entry without `pr` is read as "PR unknown"; old entries are not converted.
- `record --point merge` takes `--pr`. Without it the note is still recorded: a notification marked "merge not confirmed" is better than none.
- `record --point session-close` reads the PR and the Next Tasks from the current round's completion report. When it cannot, it records the note without a summary and says why on stderr; it never fills in from an earlier round.

### Reuse of a note

A second record for the same point, issue, addressee and PM must not send twice, and must not hide a second delivery.

| New record | Reuses |
|---|---|
| `merge` with a PR | A note with the same PR, sent or not, unless it was dropped: a note dropped before the merge must be recordable after it |
| Any other | An unsent note with the same PR, or without a PR when the new one has none: after a send it may be another delivery |

## Judging before a send

`next` and `close` look up the owner again and judge the forge state at the time they run.

| Note | Forge state | Result |
|---|---|---|
| `merge` with a PR | `MERGED` | Sent |
| `merge` with a PR | `OPEN`, `CLOSED` | Dropped, `pr-not-merged` |
| `merge` with a PR | Unreadable, or a GitLab MR | Undelivered, `pr-state-unread` |
| `merge` without a PR | Not read | Sent, marked as an unknown PR with an unconfirmed merge |
| `reopen` | Issue open | Sent |
| `reopen` | Issue not open | Dropped, `forge-state-changed` |
| `reopen` | Unreadable | Undelivered, `forge-state-unread` |

A note addressed to one PM by its PM id is not judged by the forge.

## One message text

`next` prints the message between `MESSAGE_BEGIN` and `MESSAGE_END`, and the session sends it as it is.
The mailbox display is built by the same function.
The model writes no summary of its own: a sentence written from memory is where a PR or a remaining task got lost.
The mailbox text a hook injects shortens a long summary to fit the hook's output limit and names the command that prints the rest.

## Rounds of a session

One session can deliver several times, so the PM must not read one round's report as another's.

- The current round's report is `final-report-env.json` in the sender's control directory.
- When the next round starts, that file moves to `cycle-archive/<n>/` there; a larger `n` is newer.
- A round's PRs are its own PR and those of its sibling repositories, nothing else.

| Asked with | Chosen round |
|---|---|
| `--pr` | The newest round that holds the PR |
| No `--pr` | The only round, provided the sender's notifications name no PR outside it |
| Anything else | None: `round-unknown` |

An unreadable round that could be the right one gives `record-unreadable`, not the next best round.

### Release parts

An issue released as several PRs ([release-parts.md](../claude-code/release-parts.md)) is one delivery.

- While parts are left, `delivery` answers `hold` with `no-completion-report` and adds `PART=<n>/<total>`, whichever PR is asked for.
- Afterwards the parts count as one round for `delivery`: no `--pr` means the last part, and `--pr` confirms any of them.
- A session-downstream has no archive of its session-upstream, so the parts are read from the state events too.
- `next-tasks` still needs `--pr` when the archive holds several parts, because each part left its own list.
- A `merge` note holds the number of its part as `part`.

## `delivery`: which PR delivered the issue

| Answer | Meaning |
|---|---|
| `confirmed` | One PR is settled, and it is merged |
| `hold` | Wait: no completion report yet, the PR is not merged, or its state cannot be read |
| `ask` | The records do not settle one PR; the candidates are listed for the user |

- `ask` reasons: `several-prs`, `round-unknown`, `record-unreadable`, `no-pr`.
- The candidates include PRs the forge links to the issue. The CLI never picks one, because a linked PR is not evidence of delivery.
- A PR no round holds is `hold`. When the session already reported that PR, waiting would never end, so it is `ask`.

## `next-tasks`: what the round left

The Next Tasks come from the backup copy of `WORKTREE_NOTES.md` that the round's report names.

- The answers are `found`, `none` and `unknown`; `none` is given only when the copy was read and holds no item.
- The reasons for `unknown` are `no-completion-report`, `record-unreadable`, `round-unknown`, `notes-gone`, `notes-unreadable` and `notes-overwritten`.
- `notes-overwritten` means that a newer round wrote to the same path, so its items would pass as the older round's.
- The `summary` is made before the sender files its own remaining tasks. The PM therefore reads `next-tasks` again before it files anything.

Both commands only read the sender's files.
A session whose state cannot be read is an error, never an answer.
