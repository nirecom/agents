# Send Notifications to the Issues' PM

Send this session's recorded notification points (`bin/pm-notify record`) to each issue's PM.
Design and caller table: `docs/architecture/cross-session-messaging.md` §8.
No step here blocks the workflow.
On any non-zero exit, settle as below and go on.

## PN-1. Take the next notification

- Run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" next`.
- No output → return to the caller.
- A `SEND` line → keep its `ID`, `SESSION`, and the lines between `MESSAGE_BEGIN` and `MESSAGE_END`, and continue.

## PN-2. Send

- Run ListAgents and write its output to a file under the session scratchpad with the Write tool.
- Run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" header --agents-file <list file>` (no `--role`) and keep its `msg-id`.
- Run `node "$AGENTS_MAIN_ROOT/bin/find-peer" --session <SESSION> --agents-file <list file>`.
- On exit 3 (probe), SendMessage each `PROBE_TEXT_<i>` to its `PROBE_TO_<i>` as the whole message, with no header.
- After the probes, run ListAgents again into the list file and rerun the same `find-peer` with `--probe-wait`.
- On any other non-zero exit from `find-peer`, run `pm-notify settle --id <ID> --result offline` and go back to PN-1.
- SendMessage to its `DESTINATION`: the header as the first line, then the kept message lines verbatim; add no text of your own.
- If that SendMessage fails, run its `NEXT_ON_SEND_FAILURE` and send the same message to that `DESTINATION`.
- When that also fails or `STOP_REASON` prints, settle `offline` as above and go back to PN-1.

## PN-3. Wait for the ack and settle

- Emit `<<WORKFLOW_NEXT_STEP_PAUSE: waiting for PM ack of a notification>>`.
- Start `node "$AGENTS_MAIN_ROOT/bin/peer-msg" timer --msg-id <msg-id> --seconds 60` in the background.
- When a `[peer-ack v1]` arrives, write it to a file and run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" verify --msg-id <msg-id> --expect-session <SESSION> --ack-file <ack file>`.
- Emit `<<WORKFLOW_NEXT_STEP_RESUME: PM ack wait ended>>`.
- `verify` exit 0 → `pm-notify settle --id <ID> --result ack`.
- The timer ended first or `verify` exited 3 or 4 → `--result timeout`.
- Go back to PN-1; never resend a settled notification.
