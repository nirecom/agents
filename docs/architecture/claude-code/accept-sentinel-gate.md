# Accept-sentinel gate

## Why

The step reentry limit (#3143) holds a step after `REENTRY_LIMIT` reentries until the user approves
one more. Four sentinels settle a step without a passing review or run:
`WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`, `WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED`,
`WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED` and `WORKFLOW_REENTRY_APPROVED_<step>`.

#3249 bound each of them to a recorded AskUserQuestion answer (`answer=<seq>`). #3262 replaced that
dialog: every one of these sentinels is a `settings.json` `permissions.ask` row, so the user's Allow
in the permission dialog of the echo itself is the approval. The gate is left with checking that the
reason names the right step and kind and that a held step spends its over-limit allowance at most once.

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
- `<kind>` is the accept kind: `review-tests-warnings`, `run-tests-baseline-unobserved`,
  `run-tests-unrunnable` or `reentry-approval` (each entry's `acceptKind` in ask-protected.js).
- ` over-limit` is present exactly when the step is held at the reentry limit.
- `<explanation>` has at least 3 non-space characters and no `>`, quote, `$`, backtick or shell
  operator; it is what the user read in the dialog and what the handler records as the reason.

`acceptSentinelForm` / `acceptSentinelHint` (`hooks/workflow-state/reentry/accept-gate.js`) print the
form and the re-issue procedure; every refusal message and every skill hint uses them.

## Accept step states

The gate does not judge state; each handler keeps its own check inside the same append-lock builder.

| Sentinel | The step state it accepts |
|---|---|
| `REVIEW_TESTS_WARNINGS_ACCEPTED` | review_tests `pending` with a write_code `reopen_reason`; `in_progress` with recovery evidence pinned to the current scope; `complete` with `warnings_summary` |
| `RUN_TESTS_UNRUNNABLE_ACCEPTED` | run_tests `pending` with `run_outcome=unrunnable` from a current-shape contract |
| `RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED` | `approvalRejection` is null (baseline classified at the current HEAD, only approvable rows left) |
| `REENTRY_APPROVED_<step>` | the step is held (`isReentryHeld`) |

## Gate checks

`acceptGate(events, {step, kind, reason})` runs first inside the builder and refuses, writing
nothing, when:

1. the reason does not parse, or names another step or kind;
2. the step is held and its over-limit allowance is spent (the only exits left: split the rest into
   another PR, or abort the workflow), or the reason lacks ` over-limit`;
3. the step is not held and the reason carries ` over-limit`.

On a pass it returns the explanation (`display`) and, for a held step, the mark
`{over_limit: true, accept: <kind>}`; `stampOverLimit` puts the mark on the last event of the
handler's batch. On review_tests a refusal is the `gate-refused` outcome, which keeps the terminal
marker.

## Over-limit counting

`OVER_LIMIT_PER_STEP` (1) is summed over all sources and the whole stream (`overLimitUses`): events of
the step carrying `over_limit: true` with a known accept kind, plus `step_reentry` events approved by
the reset gate. No `cycle_boundary` restarts it.

## Count range and round range

`hooks/workflow-state/reentry/window.js` separates the reentry count of a step (`reentriesOf`, the
whole stream) from the round range (`roundWindow`, from the last `cycle_boundary`), which decides
which review-round rows belong to the current cycle. `reviewCycleOf` (`reenters.js`) never repeats.

## Legacy events

State files written under #3249 may hold `accept_answer` and `accept_answer_used` events. They are no
longer valid to write; readers ignore them, except `overLimitUses`, which still counts a legacy
`accept_answer_used` with `over_limit: true` (and never a bare `accept_answer`), so an allowance spent
before #3262 stays spent. A legacy `reentry_approval` with `answer_seq` still validates.
