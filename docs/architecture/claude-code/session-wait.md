# Session Wait State

A workflow session that must wait for another task carries a session wait state (#3228).
While it is set, the session census counts the session as `waiting`, not `workflow`, so the host capacity it held is free for another fixer.
It is state, not a message: the session learns nothing until a prompt reaches it ([cross-session-messaging.md](../cross-session-messaging.md) carries the messages).

## Names

| Item | Name |
|---|---|
| Events | `session_wait_set` (`refs`: 1-10 `{repo, number}`, `by`), `session_wait_clear` (`by`); provenance `declared`, origin `session-wait` |
| Projection key | `session_wait` = `{refs, by, set_seq}`, absent when not waiting |
| Census kind | `waiting` |
| CLI | `bin/pm-state wait --session <sid> --on <ref> [--on <ref>…]`, `bin/pm-state wait --session <sid> --clear`, `bin/pm-state waits [--all]` |
| Typed command | `/session-wait [--session <sid>] <ref>…`, `/session-wait [--session <sid>] clear` (no `--session`: the typing session) |
| Guard | `hooks/block-session-wait-write.js` (PreToolUse); the rule: `judgeWaitWrite` in `hooks/lib/session-wait/authority.js` |

- `by` is `user` (typed command) or `pm-cli` (CLI); display and audit only.
- A set replaces the previous refs; a partial clear is a set with the refs that remain.
- Only a session whose workflow_init is complete can wait (`not-a-workflow-session` otherwise); a clear without a wait succeeds as a no-op.
- The wait passes to the session-downstream generation with the event stream.
- A CLI `<ref>` is `N`, `repo#N` or `owner/repo#N`: a shell reads an unquoted `#N` as a comment, so only the typed command takes it as is.

## Clearing itself

The fold (`hooks/workflow-state/state-io/session-wait.js`) drops the wait on the first `step_status` after the set that is progress:

- status `complete`, `skipped` or `in_progress`;
- a genuine provenance (a backfilled event is not progress);
- origin not `reset-sentinel` and not `workflow-init-downstream-reset`;
- step not `workflow_init`.

A step returned to `pending` is not progress.

## Census

- `kindOf` returns `waiting` for a live session with `session_wait`; an unreadable state stays `workflow`.
- `waiting` counts toward neither `workflow` nor `pm`; the detail lists `waitingSessions`.
- A reservation claimed by a waiting session stands as a workflow claimer: not consumed, not added to `reserved` (`qcd-kpi.md`).

## Who may write

Every Bash or PowerShell call of `bin/pm-state wait` must be a single plain call; any other form is blocked.
The caller is the hook input's `session_id`, never the environment.

| Caller | Result | Exit in the refusal |
|---|---|---|
| A subagent | refused `subagent` | the assigned PM from its main conversation, or the typed command |
| The target itself | refused `self` | ask the assigned PM; urgent: the typed command |
| Assigned PM undecidable | refused `undecidable` | the typed command |
| An assigned PM candidate | allowed | — |
| A PM that is not a candidate | refused `not-owner` | ask the assigned PM (`bin/pm-state owner --issue`) |
| No assigned PM; the PML2 of the target issue's repo | allowed | — |
| No assigned PM; any other caller | refused `no-owner-not-pml2` | ask that repo's PML2 (`bin/pm-state pml2 --repo`), or the typed command |

- The typed command is the user's own act and is not judged; neither is the CLI run by the user from a terminal outside Claude Code.
- A tool write of `"session_wait_` into a state file is blocked by `hooks/block-pm-state-write.js`.
- WORKFLOW_OFF does not lift the guard.

## PM display

- The PM injection's facts carry `Waiting sessions: N; list: bin/pm-state waits` (no line when N is 0; `unknown` when the census fails). The hooks and the one-string library face carry the same line.
- Detail lines `Waiting: <name or sid8> (<own issue>) on <ref>[ (closed)], …` follow it: at most 5, then `… +K more: bin/pm-state waits`.
- A PM lists the sessions it owns; a PML2 also lists the unowned waiting sessions of its repos.
- `(closed)` comes from one batched forge read (1.5 s at most); a failed read shows `(?)`.
- When the injection is split, the detail lines go ahead of parts 1..n, not into part 0.

## Session name

- A waiting work or none session is named `-#A wait #B, #C +K <rest> sid-xxxxxxxx`, or `-wait <refs> <name>` without a leading ref.
- To stay within `NAME_MAX`, the decorated name loses its `<rest>` first, then the refs of the session's own issues past the first, then `#C`; an issue ref is never cut in the middle, and a wait whose first ref does not fit is not shown.
- The name before the decoration is kept whole as `wait_base` and given back on clear; a `/rename` during the wait becomes that name.
- The name that gets the decoration is the first that exists of: the user's name, the name the hook composed for this prompt, the hook-side title in force (an LLM summary included), the last name in the session's own record, the last name in the shared record.
- When that is a decorated name the hook gave, `wait_base` is used instead, since the decorated name may be cut.
- A name the user gave (`work_user_name`) is never replaced by the hook's own name; whose name a title is: [cross-session-messaging.md §2](../cross-session-messaging.md#2-session-name-format).
- In a name taken over from the session-upstream, `wait_base` included, only a session-name suffix that is the session-upstream's own is changed to this session's; any other suffix stays, and a name without one gets none.
- The name changes on the session's next prompt; the typed command changes it on its own prompt.

## PM procedure

- **PMW-1 Set**: when an owned session must wait for another task, run `bin/pm-state wait --session <sid> --on <ref> [--on <ref>…]` (an issue of this repo is `--on 3056`, never `--on #3056`); when it waits on part of an issue (one PR), the PM judges its completion.
- **PMW-2 Check**: on `(closed)`, on a `WAIT_CLOSED` alert of the watch ([pm-progress.md](pm-progress.md#watch)), or on the PM's own check, read `qcd_max_fixer_sessions` and `workflow` / `max` from `bin/pm-state waits`.
- **PMW-3 Clear**: run `bin/pm-state wait --session <sid> --clear`; a full host does not stop the resume, but hold the next fixer assignment.
- **PMW-4 Resume**: send one resume message with `bin/peer-msg` to the `DESTINATION` from `find-peer --session <sid>`; that prompt restores the name.
