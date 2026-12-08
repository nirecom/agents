# Accept-answer gate

## Why

The step reentry limit (#3143) holds a step after `REENTRY_LIMIT` reentries until the user approves
one more. Before #3249 four routes could pass a step without that approval, or approve it more than
once:

- the reentry count restarted at every `cycle_boundary`, so a boundary reset the limit;
- the three accept sentinels (`WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`,
  `WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED`, `WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED`) took a
  free-text reason the model could write itself;
- `WORKFLOW_REENTRY_APPROVED_<step>` took a free-text reason as well;
- each approval source counted on its own, so one held step could be approved once per source.

The gate makes every accept and every over-limit approval name a recorded human answer, consumed
once.

## Count range and round range

`hooks/workflow-state/reentry/window.js` separates two ranges:

- the reentry count of a step (`reentriesOf`) runs over the whole stream; no `cycle_boundary`,
  annotation clear or session inherit restarts it;
- the round range (`roundWindow`) opens at the last `cycle_boundary`; it decides which review-round
  rows and which accept answers belong to the current cycle.

`reviewCycleOf` (`reenters.js`) is 1 plus the step's `step_reentry` events, every `cycle_boundary`
and the step's own review-cycle-origin clears, all over the whole stream, so it never repeats.

## The dialog and its answer

`bin/accept-approval-dialog --session <sid> --step <step> --accept <kind>` prints the dialog:
`DIALOG_SOURCE=workflow.accept-approval~v1;s=<step>;a=<kind>;o=<0|1>`, the `QUESTION` and the
Approve / Reject options. `o=1` when the step is held at the reentry limit; the question then says
that approving spends the step's over-limit approval. The four kinds are `review-tests-warnings`,
`run-tests-baseline-unobserved`, `run-tests-unrunnable` and `reentry-approval`
(`hooks/lib/accept-answer-source.js`).

The main conversation shows it through AskUserQuestion with `metadata.source` set to
`DIALOG_SOURCE`. `pre-tool-use-askuser-jev.js` leaves a pending entry; `record-accept-answer.js`
(PostToolUse) writes one `accept_answer` event only for a human Approve of the one canonical
question whose options match the canonical Approve / Reject options exactly (count, order, label
and description): an `answered` route, input that already carried answers, or an edited option
writes nothing, so the human always approves the wording the gate defines.
`--latest` prints `ANSWER_SEQ=<n>` of the newest matching answer only when the gate would still
accept it (see `answerUnusableReason` below); otherwise it exits 1.

## Events

- `accept_answer`: `dialog_id`, `step`, `accept`, `over_limit`, `question`, `tool_use_id`.
- `accept_answer_used`: `answer_seq`, `step`, `accept`, `over_limit` — written in the same append
  as the accept it authorizes.
- `reentry_approval` now also requires an integer `answer_seq`.

## Gate order

`acceptGate` (`hooks/workflow-state/reentry/accept-gate.js`) runs inside each handler's append-lock
builder, before the handler's own state checks. It refuses, in order, when:

1. the sentinel field is not exactly `answer=<digits>`;
2. the event at that seq is not an `accept_answer`;
3. its step or accept kind differs from the sentinel's;
4. it is at or before the last `cycle_boundary`;
5. an `accept_answer_used` already names it;
6. a `step_reentry` of the same step follows it (stale: the state the human saw has changed);
7. a newer `accept_answer` of the same step and kind exists (superseded by the later dialog);
8. the step is held and either its over-limit allowance is spent or the answer is not `o=1`.

Checks 4–7 are `answerUnusableReason`, shared with `--latest`, so an answer left unused after a
handler refused it cannot be replayed once the step moved on.

On a pass the handler records `answer#<seq>: <question>` as the reason. A refusal writes nothing
and names the re-issue procedure; on review_tests it is the `gate-refused` outcome, which keeps the
terminal marker.

## Over-limit allowance

`OVER_LIMIT_PER_STEP` (1) is summed over all sources and the whole stream: over-limit
`accept_answer_used` events plus `step_reentry` events approved by the reset gate. Once spent, a
held step has three exits only: the one over-limit approval already used, splitting the rest into
another PR, or aborting the workflow.
