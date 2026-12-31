# PM Progress: Watch and Dashboard

How a PM session notices that a workflow session needs it, and how it shows the user where the work stands (#2944).
Both read the facts when asked, because an answer from the model's memory goes stale without anyone noticing.

## Watch

A PM session is idle until something wakes it, so it could not notice that a workflow session had stopped.
`bin/pm-watch run` is a background command of the PM session: it checks every 15 minutes and ends when it has something to say.
The end of a background command wakes the model, so a quiet check costs no turn.

The watch sends no message, writes nothing to the forge and blocks nothing.
The user stops it by stopping the background task.

### What it reports

| Alert | Condition |
|---|---|
| `STALLED` | A live workflow session on one of the PM's issues had no activity for 60 minutes |
| `WAIT_CLOSED` | Every issue that a waiting session waits on is closed |

- Activity is the later of the last user or assistant line in the transcript and the last write of a subagent transcript.
  - The transcript's own modification time is not used: restarting a session moves it without any work.
- A session in session wait state is not stalled.
- Each stall and each wait is reported once. New activity, or a wait that is set again, makes the next one reportable.
- A source that cannot be read is neither "nothing to report" nor the end of a session; the next check reads it again.

### Why the PM only reads first

The watch cannot tell a stopped session from one that waits for the user or runs a long command, since none of them adds a transcript line.
On `STALLED` the PM first reads the session's steps and the end of its transcript, and sends nothing when the session waits or runs.
Reading does not count as activity, so such a session is not reported again until it moves by itself.

### Record and registration

Each PM has one record, `pm-watch/<PM id>.json` in the workflow state directory, read and written inside the PM lock.
It holds the registration, the time of the next check, and what was already reported (kept for 30 days).

- A registration is valid only for the same session, the same Claude Code process and a live watch process.
  - The session is compared too, because `/clear` changes the session id while the process stays.
- With a valid registration a second watch ends at once, so starting it twice does no harm.
- Before each check the watch ends itself when its session closed, its PM is archived, or a newer session or registration took over.
- The time of the next check outlives the process, so a restarted watch waits only for the rest of the interval.
- An alert is marked as reported, and the registration removed, before it is printed. A crash in between loses that alert; the other order would repeat it.
- A damaged record is set aside as `.bad` and the watch starts from an empty one; the next alert says so.

### Starting it

A watch dies with its session or its PC, and nothing restarts it by itself.
The PM's session start and every PM command therefore add one line with the start command while no watch runs.
That check stays cheap for the hook: it reads the record and process ids only, and takes a registration more than 5 minutes past its next check as dead.
An alert carries the same command, which the PM runs before it handles the alert.

## PM dashboard

`bin/pm-dashboard` prints the issue sequence table the PM saved with `bin/pm-state set-sequence`: one table per wave, in the saved order.
Waves of different groups do not wait for each other, and one line above the tables says so.
Closed issues leave the tables and are listed below as waiting for an update of the table.

### Status of an issue

The status is worked out at display time and never saved, so it cannot disagree with the forge.
The first row that applies wins.

| Status | Condition |
|---|---|
| `PR #N` | An open PR is linked to the issue as closing it |
| In progress | A live session on this PC holds the issue, or the board marks it as in progress |
| Not started | The forge, the board and the session list were all read, and none shows work |
| Unknown | Anything else |

- "Not started" needs all three sources, because the user may start the issue on that word.
- Each source that could not be read is named below the tables, even when the status was settled without it.
- A PR that only mentions the issue does not count, since the forge links only closing PRs.
- The whole read has 15 seconds; a source that runs out of time counts as unread.

### Reaching the user

A table that stays in a tool result is not seen by the user.
The command registers its text with the verbatim display mechanism that the Final Report uses ([settings/hooks.md](settings/hooks.md), `stop-verbatim-display-guard.js`), so a turn that ends without showing it is asked once to print it.
A redraw replaces a text the user has not seen yet.
When the registration fails, the tables are still printed and the output says `DISPLAY=not-registered`.
