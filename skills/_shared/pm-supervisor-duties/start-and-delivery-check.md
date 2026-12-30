# PM Start Check and Delivery Check

For PM sessions only.
Run each section below when its first line applies.
Save the issue sequence table and show the PM dashboard per `skills/pm-init/SKILL.md` PMI-4.

## Start check

Run it before you show the PM dashboard, only for the issues that became ready to start since the last check.

### SCK-1 — Check each issue

Read the issue's body and comments, then check:

- Its premise still holds after the issues closed since it was written.
- Every issue in its `blocked_by` is closed, and no delivery check left a gap in one.
- Its scope overlaps no other issue's.

### SCK-2 — Reflect the result

- Correct an outdated issue body only outside its `<user>` blocks.
- Move an overlapping part to one of the issues, or record the overlap in `conflicts`.
- When the premise is gone, ask the user whether to drop or rescope the issue.
- Save the table when its waves, `reason`, `blocked_by` or `conflicts` changed.

## Delivery check

Run it when a `merge` or `session-close` notification arrives, once per issue it names.
A merged PR or a closed issue alone is no delivery.

### DCK-1 — Fix the PR

Run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" delivery --issue <ref> --session <sender sid> --pr <PR>`.

- Take the sender from the header's `from-session`, or from `from=` in a `[pm-inbox]` line.
- Take the PR from the line `PR: <PR>` right after the point; when the notification names none, omit `--pr`.

| Output | Action |
|---|---|
| `DELIVERY=confirmed` | Go to DCK-2 with its `PR=`. |
| `DELIVERY=hold` | Change nothing and wait for that session's next notification. |
| `DELIVERY=hold REASON=pr-state-unread` | Run it again at your next turn. |
| `DELIVERY=ask` | Show the user the reason and the `CANDIDATE=` lines, and ask which PR delivered the issue. |
| Non-zero exit | Tell the user its stderr, and ask which PR delivered the issue. |

- Never choose a candidate yourself.
- Go to DCK-2 with the PR the user named only when that PR is merged.
- When the user says the issue was delivered without a PR, check the result the user names in DCK-2 instead.

### DCK-2 — Compare with the issue

- Compare every item of the issue's `## Changes`, scope added in comments included, with `gh pr view` and `gh pr diff` of that PR.
- Mark each item delivered, planned for a later PR of the same issue, or missing.

### DCK-3 — Act on the result

- An item is missing: consult the user on reopening the issue or filing another one, and leave the table as it is until then.
- An item is planned for a later PR: keep the issue in the table.
- All items delivered: remove the issue from the table, then run `## Start check` for the issues that became ready.
- After you save the table, present the next issue with the PM dashboard.

## Next Tasks

Run it when a `session-close` notification arrives, whatever the delivery check says.

### NTK-1 — Read them

Run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" next-tasks --session <sender sid> --pr <PR>`, with the values of DCK-1.

- `NEXT_TASKS=none`: stop here.
- `NEXT_TASKS=unknown` or a non-zero exit: show the user the reason and the notification's own Next Tasks, and ask which items remain.
  - Never treat it as none.
- When a line says entries were shortened or not listed, read the file it names.

### NTK-2 — Settle each item without an issue number

- Decide per `skills/_shared/leftover-work.md`: add it to an existing issue, file it with `/issue-create`, or drop it.
- Run NTK-1 again right before you write; skip an item that now has a number or is gone, since the sender files its own after reporting.
- Place each issue you filed, when it is in your assigned list, in the issue sequence table.

## Watch alert

Run it when `bin/pm-watch` prints `WATCH=alert`, for each `STALLED` and `WAIT_CLOSED` line.

- `STALLED`: read only that session's steps and the tail of its `transcript=` file.
  - Get the steps with `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --list --session <sid>`.
  - It waits for the user, at a sentinel or a permission dialog included: send it nothing and answer nothing for the user.
  - It still runs a command: send it nothing.
  - Neither: ask it for its status in one message.
- `WAIT_CLOSED`: do PMW-2 to PMW-4 of `docs/architecture/claude-code/session-wait.md`.
