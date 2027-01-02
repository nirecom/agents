# Session handover

A long session fills its context and loses detail at every compaction. A workflow session or a PM session can therefore hand itself over to a fresh session at a safe point, with no action from you. The session-upstream is stopped, and the session-downstream continues its work.

## What you see

- Before handing over, the session-upstream updates its progress file and reports that it is ready.
- The session-downstream is a Claude CLI background session. Open it with `claude attach <id>`.
- A message you send to the session-upstream after the handover is not delivered. The reply names the session-downstream and its `claude attach` command.
- A message you send to the session-upstream while the handover is still starting cancels it, and the message is delivered.

## When it happens

| Signal | Applies to | Condition |
|---|---|---|
| Tests reviewed | workflow session | This session completed `review_tests` and `write_code` has not started. At most once in a session chain. |
| Compaction count | workflow session, PM session | The session was compacted `SESSION_HANDOVER_COMPACTIONS` times. Only compactions of the main conversation count. A workflow session first finishes the step that was open at that point; a PM session hands over at once. |

A handover waits while background work other than the session watch is running. If it cannot be started within 15 minutes after it became due, it is given up.

| `.env` key | Default | Meaning |
|---|---|---|
| `SESSION_HANDOVER_COMPACTIONS` | `10` | `0` turns the compaction signal off. A value that is not a whole number counts as `10`. |

## Which sessions are handed over

Only a Claude CLI background session that was started by [`/wf-spawn` or `/pm-spawn`](session-spawn.md), or by an earlier handover, is handed over automatically. The session-downstream is always a Claude CLI background session.

Every other session gets neither signal, so no step is held and no message is shown. The same applies when it cannot be told how a session was started or opened.

| Session-upstream | How to continue in a session-downstream |
|---|---|
| CLI background session started by a spawn command or a handover | Automatic |
| CLI background session started another way | `/resume-session --from <session-id>` |
| CLI session opened in a terminal | `/resume-session --from <session-id>` |
| VS Code | `/resume-session --from <session-id>` |
| Claude app | `/resume-session --from <session-id>` |

A session that is neither a workflow session nor a PM session is never handed over.

## Working past a handover point

When a workflow session reaches a step that belongs to its session-downstream, that step is held. To keep working in the current session instead, approve the dialog for `<<WORKFLOW_SESSION_HANDOVER_SKIPPED: {reason}>>`.

## When a handover fails

The session-upstream stays the owner. It goes on with the work, and is restarted first if it was already stopped. The failure message carries one of these reasons.

| Reason | Meaning |
|---|---|
| the session-downstream did not take over in time | It did not confirm before the time limit. |
| the session-downstream could not be started | The launch was refused or failed. |
| the workflow state could not be copied in full | The session-downstream could not adopt the state. |
| the two sessions do not agree on the next step | The copied state leads to a different step. |
| the session-upstream could not be stopped | `claude stop` failed. |
| the end of the session-upstream could not be confirmed | It could not be shown to have ended. |
| the WIP or the PM could not be handed over | The ownership of the issues or of the PM did not move. |
| the session-downstream broke off in the middle of the handover | It ended before it finished. |
| the user wrote to the session-upstream | Your message cancelled the handover. |
| the user chose not to hand over | You approved the skip dialog. |

A message starting with "This session is not handed over to a new one" means that nothing was started: for example the launch settings of the session cannot be read, or Claude Code did not say whether background work is running.

### Restarting by hand

A restart of the session-upstream is tried up to three times, by the next session that reaches the end of a turn. After that, one message gives the command to run:

1. Check with `claude agents` that the session has ended.
2. Run the printed `claude --resume <session-id> --bg "<prompt>"`, adding no other flag.

Until you run it, no session is working on that task. Two sessions never work on it at once.

## Known limits

- An alert of the session watch that is raised just as a handover of a PM session starts may be lost.
- A race between reading the compaction signal and putting it off can delay the next offer of a handover by one compaction.
- A stale half-closed state, where `pre_final_report_gate` is the only closing step complete, still raises the compaction signal, and the handover gate does not stop `/session-close`. The session may be handed over while it is closing.
- Checked on Claude Code 2.1.358: restarting a stopped session under the same session ID, including one that works in a worktree, and recognizing sessions opened in a terminal.
- Checked with Claude CLI background sessions and a mock model: a complete automatic handover on both signals, a PM handover twice in a row and while the session watch runs, no permission prompt in `manual` mode, and continuing after a failure that follows the stop.
- Not checked: a handover with a real model on a real issue, and any failure after the stop other than a failed transfer of ownership. A Stop hook wait of 352 seconds was checked with a separate test hook, not with the handover hook itself.
