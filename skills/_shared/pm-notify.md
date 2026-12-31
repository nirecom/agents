# Send Notifications to the Issues' PM

Send this session's recorded notification points (`bin/pm-notify record`) to each issue's PM.
Design and caller table: `docs/architecture/cross-session-messaging.md` §8.
No step here blocks the workflow: on `ACTION=blocked` or `ACTION=stop`, return to the caller and go on.

## PN-1. Start

Run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" pm-notify --at start --session $CLAUDE_CODE_SESSION_ID` and follow each printed `NEXT_HINT` until it says the procedure ends.

`bin/worktree-notes-triage.js consult` sends its own message by the next two steps.

## PN-2. Send

- Write the ListAgents output to a scratchpad file; `peer-msg header` and `find-peer --session` take it as `--agents-file`.
- SendMessage to the `DESTINATION` of `find-peer`, the header as the first line.

## PN-3. Wait

Emit `<<WORKFLOW_NEXT_STEP_PAUSE: {reason}>>`, start `peer-msg timer` in the background, and emit `<<WORKFLOW_NEXT_STEP_RESUME: {reason}>>` when the wait ends.
