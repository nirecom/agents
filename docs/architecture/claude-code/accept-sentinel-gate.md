# Accept-sentinel gate

## Why

The step reentry limit (#3143) holds a step after `REENTRY_LIMIT` reentries until the user approves
one more. Four sentinels settle a step without a passing review or run:
`WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`, `WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED`,
`WORKFLOW_REENTRY_APPROVED_<step>` and `WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_<step>` (#3267: the user
accepts the concerns the step's last review left open).

#3249 bound each of them to a recorded AskUserQuestion answer (`answer=<seq>`). #3262 replaced that
dialog: every one of these sentinels is a `settings.json` `permissions.ask` row, so the user's Allow
in the permission dialog of the echo itself is the approval. The gate is left with checking that the
reason names the right step and kind and that a held step's reason carries ` over-limit`.

Before #3267 a held step could spend its over-limit allowance once per stream, so a step held a
second time had no exit but abort. Now every approved exit restarts the step's count (Reentry
anchor), and only an exit that applies to the step's state reaches the dialog (Exit applicability).

## Accepted form

The sentinel must run as one standalone Bash call of exactly
`echo "<<WORKFLOW_<NAME>: <reason>>>"`. Any other shape (a chain, a pipe, a substitution, another
interpreter, surrounding whitespace) is refused before the ask dialog by the ask-protected output guard; the sentinel list and
the accepted forms live in `hooks/lib/sentinel-patterns/ask-protected.js` (SSOT). An automatic
`allow` of a hook never reaches these commands, so the dialog is the only way through.

The `PowerShell` and `Monitor` tools are refused for the same sentinels, because the `permissions.ask`
rows are written for `Bash` only. When a hook's input cannot be parsed, these two tools get the same
fail-safe block as `Bash`.

## Reason format

`step=<step> kind=<kind>[ over-limit] <explanation>`

- `<step>` is the step the handler settles (`review_tests`, `run_tests`, or the reentry step).
- `<kind>` is the accept kind: `review-tests-warnings`, `run-tests-unrunnable`, `reentry-approval` or
  `review-residual` (each entry's `acceptKind` in ask-protected.js).
- ` over-limit` is present exactly when the step is held at the reentry limit.
- `<explanation>` has at least 3 non-space characters and no `>`, quote, `$`, backtick or shell
  operator; it is what the user read in the dialog and what the handler records as the reason.

`acceptSentinelForm` / `acceptSentinelHint` (`hooks/workflow-state/reentry/accept-gate.js`) print the
form and the re-issue procedure; every refusal message and every skill hint uses them.

## Accept step states

The gate does not judge state; each handler keeps its own check inside the same append-lock builder,
and `judge` (Exit applicability) reads the same predicates before the dialog.

| Sentinel | The step state it accepts |
|---|---|
| `REVIEW_TESTS_WARNINGS_ACCEPTED` | review_tests `pending` with a write_code `reopen_reason`; `in_progress` with recovery evidence pinned to the current scope; `complete` with `warnings_summary` |
| `RUN_TESTS_UNRUNNABLE_ACCEPTED` | run_tests `pending` with `run_outcome=unrunnable` from a current-shape contract, or `pending` after a failing run with at least one block row and no other `pending` row; `rerun` rows are block rows (`blockAcceptRejection` is null; `test-result-contract.md`) |
| `REENTRY_APPROVED_<step>` | the step is held (`isReentryHeld`) |
| `REVIEW_RESIDUAL_ACCEPTED_<step>` | outline, detail or review_security, not yet complete or skipped, whose last review in the cycle left an open or reopened concern; review_security completes, outline / detail stay pending for their CONFIRM gate |

## Gate checks

`acceptGate(events, {step, kind, reason})` runs first inside the builder and refuses, writing
nothing, when:

1. the reason does not parse, or names another step or kind;
2. the step is held and the reason lacks ` over-limit`;
3. the step is not held and the reason carries ` over-limit`.

On a pass it returns the explanation (`display`) and, for a held step, the mark
`{over_limit: true, accept: <kind>}`; `stampOverLimit` puts the mark on the last event of the
handler's batch, which becomes the step's reentry anchor. On review_tests a refusal is the
`gate-refused` outcome, which keeps the terminal marker.

## Reentry anchor

`anchorOf` / `countSinceAnchor` (`hooks/workflow-state/reentry/anchor.js`) count a step's
`step_reentry` events after its anchor, the latest of: a `reentry_approval`, a `step_reentry` the reset
gate approved, and an over-limit event of a known accept kind. The step is held when that count reaches
`REENTRY_LIMIT`, so after an approved exit it may re-enter `REENTRY_LIMIT` more times before the next
hold. No `cycle_boundary`, init, inherit or under-limit accept is an anchor.

## Exit applicability

`judge` (`hooks/workflow-state/reentry/exit-applicability.js`) decides whether an exit applies to the
step now, for three readers: the PreToolUse guard `hooks/workflow-gate/reentry-exit-guard.js` refuses an
exit that does not apply, or cannot be judged, before the ask dialog and prints the exits that do;
the held guidance (`bin/lib/codex-review-loop/held-guidance.js`, printed by next-step and by the
review-round refusal) offers only applicable exits with the facts the user needs (concerns left, open
HIGH, files changed after the last review, the reentry note); the handlers re-check the same
predicates inside their lock.

Two reasons make an exit applicable even to a `complete` step (#2929), so a review after completion
still has an exit without a new sentinel: `extra-delta-residual` (the last row of the round window is
an extra-delta round that ended exit 2 or 6) and `dropped-pending` (paths are still Dropped, no accept
has followed, and no re-run can send them: the round budget is used up, or the whole input is over the
limit). While a round can still send them the exit is refused as `dropped-resend`, because an accept
would skip a review that is still possible. An accept covers only the Dropped records that meet the
condition, also when it is given for concerns. The plan steps and review_security take
`REVIEW_RESIDUAL_ACCEPTED_<step>`, review_tests takes `REVIEW_TESTS_WARNINGS_ACCEPTED`; an accept
records `accepted_at` on the Dropped record. A round record or a Dropped record that cannot be read
makes the exit `undeterminable`, never applicable. The commit gate
(`hooks/workflow-gate/review-delta-checker.js`) blocks on an extra-delta residual and on any
unaccepted Dropped path, and names only the re-run while a round can still send it; the recorded
review version itself is described in `review-baseline.md`.

## Count range and round range

`hooks/workflow-state/reentry/window.js` separates the reentry count of a step (`reentriesOf`, the
whole stream) from the round range (`roundWindow`, from the last `cycle_boundary`), which decides
which review-round rows belong to the current cycle. `reviewCycleOf` (`reenters.js`) never repeats.

## Plan impact user verdict

`WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=<none|step> key=<8 hex> reason=<reason>` (#2929) shares the
accepted form, the ask dialog and the output guard above, but accepts no step: it records the user's
verdict on a changed plan. It has no `acceptKind`, so `acceptGate` and the reentry anchor do not apply.
Its own checks are the current `key` and unedited plans; see
[plan-impact-judgment.md](plan-impact-judgment.md).

## Early check approval

`WORKFLOW_EARLY_CHECK_ACCEPTED: step=<write_tests|write_code|docs> key=<8 hex> <reason>` (#3085) also
shares the accepted form, the ask dialog and the output guard, and settles no step. It lets one passage
of one boundary through with the violations the early pre-commit check showed; `acceptGate` and the
reentry anchor do not apply, and the commit still blocks those violations. Conditions:
[pre-commit-runner.md](pre-commit-runner.md#approval-of-shown-violations).

## Legacy events

State files written under #3249 may hold `accept_answer` and `accept_answer_used` events. They are no
longer valid to write; readers ignore them, except `anchorOf`, which takes a legacy
`accept_answer_used` with `over_limit: true` as an anchor (never a bare `accept_answer`). A legacy
`reentry_approval` with `answer_seq` still validates.
