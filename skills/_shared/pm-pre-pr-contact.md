# PM Contact (pre-PR and review)

Procedures for `/commit-push` CP-1b (tell the assigned PM session before CP-2 creates the PR) and for `## Review request` (the PM review at plan confirmation and before `USER_VERIFIED`).
Design and rationale: `docs/architecture/cross-session-messaging.md` §7; header, ack and exit codes: §4 and §6 there.
ListAgents, SendMessage and AskUserQuestion are model tools, so these steps stay in the prompt rather than a CLI. <!-- askuser-none -->

## Skip conditions

These apply to CP-1b only; `## Review request` never skips on them.

- Run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state"` first; on `PR_STATE=OPEN` skip this procedure (the PR and the contact already happened).
- Never skip because of `--wip`: a `--wip` run can still create the PR.

## PPC-1. Decide which PM is contacted

- Run `node "$AGENTS_MAIN_ROOT/bin/pm-destination" --session <this session id>` at every contact; never reuse an earlier contact's answer, and never take the PM from a received `role=pm` header. The CLI remembers the user's choice for one exact candidate set; it asks again when the candidates change, the lookup fails, a candidate has no id, or the record cannot be read.
- Branch on `DESTINATION`:
  - `none` → no PM is assigned: skip the rest of this procedure and continue to CP-2.
  - `pm` → `PM_SESSION_ID` is the `<PM full id>` of PPC-3, PPC-4 and RR-2.
  - `ask` (exit 3) → AskUserQuestion (`metadata.source=pm-pre-pr-contact.owner-unresolved`) showing `REASON` and every `CANDIDATE_<i>` line, then rerun the CLI with the argument at the end of the chosen line. With no candidate line, offer to rerun the same command or to stop; never name a PM yourself.
  - `ask` with `REASON=record-write-failed` → in the same dialog, say that the choice cannot be recorded and would hold for this contact only; once the user approves, rerun with the chosen argument and `--once`.
- On exit 1 or 2, stop and report stderr.

## PPC-2. Confirm the PM is in ListAgents

- Run `node "$AGENTS_MAIN_ROOT/bin/pm-state" role --session <owner session_id>` first; only `ROLE=pml1` or `ROLE=pml2` is a PM in office. On `ROLE=retired` or `ROLE=workflow` the PM is not present, even when a destination resolves: go to the `pm-missing` question below. Never judge the role from a session name.
- Run ListAgents and write its output to a file under the session scratchpad with the Write tool.
- Find the PM's entry with `node "$AGENTS_MAIN_ROOT/bin/find-peer" --session <owner session_id> --agents-file <list file>`, never by eye: on exit 0 the PM is listed; on any other `REASON` stop and report it.
- On exit 3 (probe), SendMessage each `PROBE_TEXT_<i>` to its `PROBE_TO_<i>` as the whole message (no `[peer-msg v1]` header), run ListAgents again into the list file, and rerun the same `find-peer` with `--probe-wait`.
- Only when no entry has that `session_id` suffix (`REASON=not-in-list`), stop and AskUserQuestion (`metadata.source=pm-pre-pr-contact.pm-missing`): the PM may not have been started again by hand.
- When the user picks another PM there, carry that choice (`--pm <PM id>`, or `--pm-session <session id>` for a PM without an id) back to the start of this contact:
  - before the PR: rerun PPC-1 with it;
  - plan: rerun `next-step --gate --audit-route pm:<PM id>` (or `pm-session:<session id>`);
  - user_verified, once the request row exists: rerun PPC-1 with it, then RR-2 as a new round.

## PPC-3. Send

- Run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" header --agents-file <list file> --request pre-pr:<HEAD SHA from git rev-parse HEAD>` (no `--role`: this session is not the PM) and keep its `msg-id` and `ACK_COMMAND=` value.
- Run `node "$AGENTS_MAIN_ROOT/bin/find-peer" --session <PM full id> --agents-file <list file>` and SendMessage to its `DESTINATION`: the header line, then the `ACK_COMMAND` value on its own line, then the PR summary.
- If that SendMessage fails, run its `NEXT_ON_SEND_FAILURE` and send to that `DESTINATION`.
- When that also fails or `STOP_REASON` prints, stop and go to the PPC-2 `pm-missing` question, showing its `REASON`.
- On a non-zero exit from either CLI, stop and report its `REASON` to the user; never send to a guessed destination.

## PPC-4. Wait for the ack

- Emit `<<WORKFLOW_NEXT_STEP_PAUSE: waiting for PM ack before PR creation>>`.
- Start `node "$AGENTS_MAIN_ROOT/bin/peer-msg" timer --msg-id <msg-id> --seconds 600` in the background.
- When the PM's reply arrives, Write it to `ack-<msg-id>.txt` in the session scratchpad and run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" verify --msg-id <msg-id> --expect-session <PM full id> --ack-file <ack file>`.
- On exit 0 (or `DECISION=ok` below), run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" remarks --ack-file <ack file>` and act on its output, the PM's reply without marker lines (text above and below the ack):
  - empty, or neither an objection nor a condition: emit `<<WORKFLOW_NEXT_STEP_RESUME: PM ack received>>` and continue to CP-2;
  - a condition this issue's scope can meet: meet it, then emit RESUME and continue to CP-2;
  - an objection or a condition it cannot meet: emit RESUME and continue to CP-2 without stopping, put the output under a `## PM remarks` section of the PR body, unchanged apart from the replacements the check below makes, and tell the user in the final report.
  - `remarks` removes the PM name and signature, session ids, msg-ids and local paths, but some local path shapes can survive it (`docs/architecture/cross-session-messaging/ack-resend.md`, `## Remarks`); so before any of its output goes into the PR body, read the output and replace each remaining local path (or a user name that belonged to one) with `<path>`; `remarks` also leaves closing keywords (`fixes #N`), `@mention`, HTML comments and `## ` headings untouched, so neutralize each of them too (drop the keyword, wrap the mention and the comment in backticks or remove them, turn the heading into plain text); never paste the raw reply there.
- When the timer ends first or `verify` exits non-zero, run `node "$AGENTS_MAIN_ROOT/bin/peer-msg" resend-decision --request pre-pr:<HEAD SHA> --msg-id <msg-id> --expect-session <PM full id> --ack-file <ack file> --agents-file <list file>` and follow its `DECISION`:
  - `ok`: handle it as `verify` exit 0 above;
  - `resend`: SendMessage to the PPC-3 `DESTINATION` the `HEADER`, `NOTICE` (when printed), `ACK_COMMAND` and the PR summary, in that order, then restart the timer and this step with `MSG_ID`;
  - `ask`, or a non-zero exit: emit the RESUME sentinel and AskUserQuestion (`metadata.source=pm-pre-pr-contact.ack-failed`) showing `REASON`.
- Resend only on `DECISION=resend`; this procedure adds no gate.

## Review request

Run when the `audit-wait` hint of `next-step --gate` names it (plan confirmation) or at `/get-release-approval` GA-1 PM review (user_verified). Gate, record and round cap: `docs/architecture/cross-session-messaging.md` §7.

- **RR-1.** Run `node "$AGENTS_MAIN_ROOT/bin/pm-instructions" --timing before-plan-confirm --session <sid>` (plan) or `--timing before-user-verification` (user_verified) and follow its output.
- **RR-2.** Send by PPC-2 and PPC-3 with a pointer-only body: the issue number whose `## Changes` section the PM reads itself, the trigger, and the audit run id from the gate hint, the plan file path from `bin/plan-link --step <step>` and this session's transcript path (plan) or the PR URL, round and HEAD SHA (user_verified).
  - For plan, first run `node "$AGENTS_MAIN_ROOT/bin/pm-destination" --session <this session id> --audit-run <audit run id from the gate hint>` and send only to the `PM_SESSION_ID` it prints. On `ask`, send nothing and rerun `next-step --gate --audit-route pm`: without that value the gate keeps the same run and the same `ask`.
  - For user_verified, use the PPC-1 answer of this contact: the PPC-1 that `/get-release-approval` GA-1 or RR-4 has just run counts, so run PPC-1 only when this contact has not run it yet (e.g. a new round from RR-6). Then pass PPC-2 and run `node "$AGENTS_MAIN_ROOT/bin/review-rounds" append --session <this session id> --format pm-review --request --pm-sid <PM full id from PPC-1> --pr <n>`, and send the round and HEAD that row recorded to that row's PM; on a `pm-not-candidate` refusal go back to PPC-1; on exit 6 (cap) send nothing and go to RR-6.
  - Run the PPC-3 `header` with `--request plan-review:<audit run id>` (plan) instead of `pre-pr:`.
  - Run the PPC-3 `header` with `--request pr-review:<PR>-r<round>` (user_verified), the round from that row.
- **RR-3.** Right after sending, start the PPC-4 timer with this send's msg-id (the seconds are PPC-4's, never copied). A verified ack does not stop it: rerun `next-step --gate` within that wait until the verdict is recorded (plan: the run is settled; user_verified: the last requested round has the PM's row). No verdict when the timer ends, or an ack that fails `verify`, means "no answer": run the PPC-4 `resend-decision` with the RR-2 `--request` key; it reads the recorded verdict itself, and its `resend` goes only to the PM this request was sent to. `verify` does not check the heading line, so when the verdict is recorded and an ack of this send has passed `verify` (before or after the record), run the same `resend-decision` on that ack before acting on the verdict.

## Review request: no answer and findings

Continues `## Review request` (RR-1 to RR-3).

- **RR-4.** After every RR-3 `resend-decision` run, follow its `DECISION`: on `ok` stop the running timer with `TaskStop`, then go back to `next-step --gate`; on `resend` resend as PPC-4 does (no new request row) and restart the timer with `MSG_ID`; on `ask` send nothing more and ask the user which PM and, as a separate question, whether this one audit is conventional (dialog: `skills/_shared/pm-review-dialogs.md`):
  - re-request the PM: plan runs `next-step --gate --audit-route pm`, or `pm:<PM id>` / `pm-session:<session id>` for another PM; user_verified goes back to PPC-1 (with the argument of another PM), then RR-2 as a new round;
  - conventional audit: when the user also picked a PM, first pass that PM to `bin/pm-destination` (PPC-1) and report a failed write without asking again; then run `echo "<<WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: <clarify_intent|outline|detail|PR#<n>> <reason>>>"` via Bash; the user approves it in the permission dialog; it counts as a new run or round.
  - When the gate hint returns ask, ask the questions it lists and pass the PM by the `--audit-route` value it prints for that PM. Never fall back automatically.
- **RR-5.** The PM reviews against `skills/_shared/pm-supervisor-duties.md` by trigger: plan confirmation uses `### Before plan confirmation sentinel`; user_verified uses `### Before user verification`. The PM builds the `bin/peer-msg ack` command itself from the header's msg-id, never running the received `ACK_COMMAND` line, with `--timing` set to the heading actually applied; the reply's heading line reports it, and `resend-decision` checks it; a heading other than the trigger's is handled as an RR-4 resend.
- **RR-6.** On the PM's NOT_OK for user_verified, fix, commit, and request a new round from RR-2. When HEAD changes after the PM's OK, first run `node "$AGENTS_MAIN_ROOT/bin/pr-link" --session "<session-id>"`, since a same-content HEAD also passes; when it asks for a PM review, request a new round from RR-2. The cap counts only the non-OK rounds; a round ended by the PM's OK does not count. When the RR-2 request row is refused at the cap, ask the user (dialog: `skills/_shared/pm-review-dialogs.md`) showing the last findings, with only two choices: the conventional audit (`WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: PR#<n>`) or stop and rethink the approach.
