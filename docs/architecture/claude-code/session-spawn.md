# Session Spawn

How `wf-spawn` and `pm-spawn` start an independent background session without exceeding the host limit, without
starting two sessions for one issue, and without letting the model open a PM session. Using the commands:
[docs/session-spawn.md](../../session-spawn.md).

## Why a launcher

`claude --bg` alone has three gaps:

- **No limit.** A session counts toward `MAX_SESSIONS_PER_HOST` only when its own workflow state exists. Several starts
  in a row would each see the same free room.
- **No owner.** Nothing stops a second session for an issue that another session is just starting on.
- **A foreign environment.** The environment of a background session comes from the background service of Claude Code,
  not from the caller, so model, gateway and `PATH` can be those of an older start.

The launcher closes them with a reservation taken under one lock, and a settings file composed for each start.

## Entry points

| Entry | Origin | Who may use it |
|---|---|---|
| `bin/wf-spawn` | terminal, or the `/wf-spawn` skill through a permission dialog | user and model |
| `bin/pm-spawn` | terminal | user |
| `hooks/user-prompt-submit-pm-spawn.js` | a typed `/pm-spawn` | user |
| `bin/session-handover` | a [session handover](../../session-handover.md) ticket | the handover program |

All four call `spawnSession()` of `bin/lib/session-spawn/index.js`, the one place that holds the order of a launch.
`refusal.js` owns every reason code, its exit code and its way out.

### Handover start

A handover replaces a running session, so it goes through the same launcher with a ticket instead of arguments. Kind,
name and issues come from the ticket and the state of the session-upstream (`handover.js`). The checked ticket changes
four judgments:

- **`pm-origin` is skipped.** The user started the PM session-upstream; the session-downstream only continues it.
- **`pm-name-taken` ignores the session-upstream's own PM.** Any other holder of the name still refuses.
- **Room is not checked** (`MAX_SESSIONS_PER_HOST`, `no-capacity`), and the duplicate check ignores the
  session-upstream and the fixer reservations it claimed. It stops once the session-downstream takes over.
- **The local LLM choice is copied** from the launch settings of the session-upstream. When they cannot be read, the
  start is refused as `handover-launch-record`.

A typed prompt reaches only a UserPromptSubmit hook, so it proves that the user asked. A command cannot prove that. For
this reason `bin/pm-spawn` requires a TTY on stdin and no `CLAUDECODE` or `CLAUDE_CODE_SESSION_ID`, and two hooks stop
the model earlier:

- `hooks/deny-llm-pm-command.js` denies the `pm-spawn` skill (fail-closed).
- `hooks/block-direct-session-spawn.js` denies `claude --bg`, `pm-spawn`, and a `/pm-spawn` prompt handed to another
  `claude`. It is fail-open: a mention or a line that cannot be parsed passes. The census still counts a session that
  slips through once it has a workflow or PM state.

## Order of a launch

Everything that can refuse for a known cause runs before anything is written.

| # | Step | Refusal codes |
|---|---|---|
| 1 | Parse the arguments, and read the first prompt back with the parser of `/pm-init` | `usage` |
| 2 | Pin `AGENTS_MAIN_ROOT` to the main worktree of this checkout | `main-root-unknown` |
| 3 | PM only: origin, then the PM name | `pm-origin`, `pm-state-unreadable`, `pm-name-taken` |
| 4 | Main worktree of the caller's folder | `no-repository` |
| 5 | Issues to `owner/repo#N` keys | `repo-unresolved` |
| 6 | Model, effort and local LLM file from the global `.env` | `env-value`, `env-unreadable` |
| 7 | `MAX_SESSIONS_PER_HOST` | `env-value`, `env-unreadable` |
| 8 | Claude folder and the `claude` executable | `claude-config-dir`, `no-claude` |
| 9 | Trust record of the main worktree | `untrusted`, `trust-unknown` |
| 10 | `--local-llm` only: TCP connection to the gateway | `gateway-unreachable` |
| 11 | Reservation: census, duplicate and room, judged in one lock | `starting`, `running`, `unknown`, `no-capacity`, `lock-timeout`, `reservations-unusable` |
| 12 | Sweep old settings files, write the new one | `settings-file` |
| 13 | `claude --bg` | `launch-failed`, `launch-unconfirmed` |
| 14 | Write the ID to the `.id` file, then to the reservation | none (a warning when both fail) |

Exit codes separate what the caller can do next: 2 arguments, 3 refused for a known cause, 4 cannot be decided, 5 not
started or not confirmed. An unreadable input always gives 4, never a pass.

- Step 14 writes `.id` before it waits for the lock. A stop in between still leaves the ID, which the next reader of the
  reservations picks up.
- `launch-failed` needs a failure exit within the time limit and no ID in the output. It releases the reservation. Any
  other end without an ID is unconfirmed and keeps it, because the session may still come up.
- From the hook, every wait is cut to fit the 10-second hook timeout. The time for `claude`, the settling and the output
  is set aside first. When too little is left, the result is `busy` and nothing is started.

## Reservations

Spawn reservations share `~/.agents/session-reservations/reservations.json` and its lock with the QCD fixers. The file,
the lock and the census formula are described in [qcd-kpi.md](qcd-kpi.md#fixer-reservations). A spawn record adds:

| Field | Content |
|---|---|
| `purpose` | `session-spawn` |
| `issue` | `spawn:<owner/repo#N>`, or `spawn:pm:<name in lower case>` |
| `spawn.launch_id` | Name of the settings files |
| `spawn.short_id` | The 8-digit ID, or null until it is known |
| `spawn.kind`, `spawn.weight` | `workflow` with 1, `pm` with 0.25 |
| `spawn.issues`, `spawn.name` | What the session holds |
| `spawn.launch_until` | 120 seconds after the reservation |
| `spawn.claude_dir` | Claude folder the session belongs to |
| `spawn.prior` | Fixer reservations of the same issues that this start took over |

The record itself never expires by age. Its end is derived from what the session has done.

### Stages

No stage is stored. `stageOf` derives it each time from the record, the live session list, the `.id` file and the
background record, read in that order.

| Stage | Condition | Room taken | Record |
|---|---|---|---|
| `launching` | No ID, before `launch_until` | the larger of the weight and the number of `prior` | kept |
| `expired` | No ID, after `launch_until` | 0 | removed, `prior` restored |
| `held` | ID known, session not listed, end not confirmed | weight | kept, with no time limit |
| `uninitialized` | Session alive, no workflow or PM state of its own yet | weight, once | kept, `prior` dropped |
| `initialized` | Session alive with its own state | 0; the session itself is counted | removed |
| `closed` | Session alive, its work closed | 0 | removed |
| `ended` | Session not listed, after `launch_until`, and the background record says it ended | 0 | removed, `prior` not restored |

- `ended` needs positive evidence: the state `stopped`, `failed` or `done` in the background record. For a session of
  another Claude folder, `done` is not enough.
- A session that is alive but not listed yet stays `held`, so a slow start never frees its room.
- `launching`, `held` and `uninitialized` refuse the same issue or PM name as `starting`; `initialized` refuses it as
  `running`. When the holder cannot be read, the answer is `unknown`.
- Only a writer that holds the lock changes the file. The census runs the same settling in memory only.

## Environment of the session

Three layers, each for a reason the one before cannot cover:

1. **Process environment.** Variables that tie the child to the caller are removed: `CLAUDECODE`,
   `CLAUDE_CODE_SESSION_ID`, `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL`,
   `MSYS2_ARG_CONV_EXCL` and every `ANTHROPIC_*`. This matters when this start is the one that brings up the background
   service.
2. **Settings file (`--settings`).** It reaches the session even when the service was started earlier. A fixed list in
   `env.js` is set to an empty string to cancel values left in the service, except for variables that the user or
   project settings define. The `env` of the local LLM file comes on top, then `AGENTS_MAIN_ROOT` and `PATH` with the
   folder of the running `node` first.
3. **User environment (installer).** Hooks run through `node` and `$AGENTS_MAIN_ROOT`, and sessions opened by hand or
   from a desktop do not pass through the launcher. `install/win/session-env.ps1` and `install/linux/session-env.sh`
   record both values with a `node` path that survives a version change.

The settings file also carries the start name in `AGENTS_SPAWN_SESSION_NAME`, and a child start drops the caller's.
The title hook reads it to replace that name, which it would otherwise keep as the user's
([session-title.md](../cross-session-messaging/session-title.md#whose-name-it-is)).

Model, effort and the `manual` permission mode are passed as flags. Model and effort come only from the global `.env`:
an environment variable or `.env.local` of the calling project must not change which model a session runs on.

### Settings file lifetime

`~/.agents/session-spawn/` holds, for each launch, `.settings.json`, `.dir` (the Claude folder), `.id` and `.ended`. The
folder is readable by the user only on POSIX, since a local LLM file can carry credentials.

`claude respawn` reads the settings file again, so it must outlive the session. Every launch sweeps: it notes in
`.ended` when a session is first seen ended, and deletes the files when it is still ended 120 hours later. A session
seen alive again loses its `.ended`. When the session list cannot be read, nothing is deleted. A failed handover restarts
the session-upstream with these files, so the sweep keeps every launch named by an open handover ticket, and deletes
nothing when such a ticket cannot be read.

## Dependence on formats that are not public

| Read | Used for | When it changes |
|---|---|---|
| `projects[<folder>].hasTrustDialogAccepted` in `.claude.json` | Trust | A missing record refuses as `untrusted`, an unreadable file as `trust-unknown` |
| Live session list below the Claude folder | Census, duplicates, sweep | `unknown`; the sweep deletes nothing |
| Background record below the Claude folder | End of a session, its session IDs | The reservation stays `held` and keeps its room |
| `backgrounded … <8 hex digits>` in the output of `claude --bg` | The ID | `launch-unconfirmed` |

Every change therefore ends in a refusal or in room counted as taken. The cost is that a Claude Code update can stop
starts by command until the reader is fixed. `claude --bg` typed by the user in a terminal remains as the way around.

`hooks/lib/claude-background-record.js` is the only reader of the background record. After `/clear`, a session keeps its
8-digit ID and gets a new session ID, so the reader returns both.

## Limits

- **A pseudo-terminal looks like the user.** `pm-spawn` cannot tell a TTY made by a program from a real one.
- **Unknown variables of the service pass.** Only the listed variables are cancelled. A new `ANTHROPIC_*` variable held
  by a running service can reach the session.
- **A start without a readable ID loses its room after 120 seconds.** The session is counted again when its own state
  exists.
- **One Claude folder at a time.** Sessions of another `CLAUDE_CONFIG_DIR` are not counted.
- **Sessions opened by hand** and not initialized are not counted.
- **The gateway check is a TCP connection.** It does not prove that the model or the credentials work.
- **A checkout of an older version** does not know spawn records. Mixing versions counts more room as taken, not less.
