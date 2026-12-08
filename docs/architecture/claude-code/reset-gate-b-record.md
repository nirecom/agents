# Reset Gate: B Record, Uncounted Resets and Trusted Skips

What and why for the #3170 and #3038 changes to the `WORKFLOW_RESET_FROM_<step>` gate
(`hooks/gate-reset-from-sentinel.js`) and its reset handler. The gate itself and the step reentry
limit (#3143) are described in [settings/hooks.md](settings/hooks.md); this file owns the B record,
which resets count toward the limit, and which skipped steps a reset passes.

## Why

In the upstream-inconsistency pause of the review loop, the user who answers B (fix the upstream
artifact) has already decided to return to an earlier plan step. The reset that follows hit the
structural ask for a CONFIRM_* flag not off, so the user confirmed the same decision twice. The B
record lets the gate stand on the user's own answer instead. The step reentry limit ask is not part
of that decision and still applies.

## B record

`hooks/record-upstream-b-answer.js` (PostToolUse on AskUserQuestion) pairs the dialog with the
pending entry that `hooks/pre-tool-use-askuser-jev.js` left for the same `tool_use_id`. Only a human
answer counts: a dialog Jev answered writes nothing. Each question answered B writes one
`upstream_b_choice` event; its fields and schema check are in
`hooks/workflow-state/upstream-b/record.js`.

The dialog carries the review run and the return step of each question in `metadata.source`. The
payload grammar is owned by `hooks/lib/upstream-b-source.js`; a payload it cannot decode yields no record.

## Validity rule

`hooks/workflow-state/upstream-b/valid.js` decides which record a reset may stand on (user decision 2026-11-30):

- R is the set of `upstream_b_choice` records with the same format and the same review run.
- E is R's earliest return step in `VALID_STEPS` order.
- The structural ask is skipped only when all of these hold: the reset target equals E, R is the
  latest run of its format, and no record of R is consumed.

Example: in one run, the B answers return C1 to outline and C2 to clarify_intent. E is
clarify_intent, so only the reset to clarify_intent skips the ask; a reset to outline still asks.

"Latest run" is checked in this order: R's cycle equals the format's current review cycle, then no
review-rounds row of the format is later than R's run. The review cycle is derived from the events
(#3038, `reviewCycleOf` in `hooks/workflow-state/reentry/reenters.js`): 1 plus the step's
`step_reentry` events plus every `cycle_boundary` plus the step's own review-cycle-origin annotation
clears, counted over the whole stream so the number never
falls back and collides with an older run. A clear of another step's annotations is not counted;
otherwise the cycle would move while the step's window and rounds did not, and a valid record would
lapse. The retired `<format>-review-cycle.txt` is never read.

Any doubt in reading the review state yields no record, and the structural ask stands.

## Consumption

When the gate skips the ask on a record, it records an `upstream_b_ask_skip` bound to the call's
`tool_use_id`; without that write the ask stands. The reset handler re-checks the record inside its
own append lock and refuses the reset when the record the gate stood on is no longer valid. An
applied reset records the record's `upstream_b_seq` on its `reset` event
(`hooks/workflow-mark/reset-handler/upstream-b.js`). Consuming any record of R consumes all of R,
so one B answer approves one reset. The step reentry limit ask still applies to that reset.

## Uncounted resets

A reset counts toward the step reentry limit only through the `step_reentry` events it writes
(`hooks/workflow-mark/reset-handler.js` `resetReentries`). One is written per step in range that
the reset re-enters (#3038, `reentersOnReset` in `hooks/workflow-state/reentry/reenters.js`): a
complete step, or a pending step whose review loop already recorded a round in the current round
range (from the last `cycle_boundary`; `roundWindow` in `hooks/workflow-state/reentry/window.js`).
The second case keeps a reset during a review (step still pending) from restarting the review at
round 1 unnoticed. The reentry count itself runs over the whole stream (#3249): no `cycle_boundary`,
annotation clear or session inherit restarts it. The gate's limit check and every other
`withReentry` writer share the same rule. Not counted:

- a reset whose write failed (refused, or an unreadable state) leaves no event;
- a reset that re-enters no step (every step in range pending with no review round in the round range,
  or skipped) writes its `reset` event but no `step_reentry`. A retry right after a reset is one:
  the first reset's `step_reentry` moved the step's reentry count, and no round carries the new count yet.

## Trusted skip

A gated step that is `skipped` passes the reset handler's prior-gate check without an approval when
its skip is trusted (#3038, `hooks/workflow-state/trusted-skip.js`), so a reset the user decided is
not refused for a skip that was itself decided. Its latest `skipped` event s0 must carry one of
three grounds, written after s0 and before the first progress p:

| Ground | Steps | Holds when |
|---|---|---|
| recorded-verdict | outline, detail | the latest `skip_reason` starts with the recorded-verdict prefix |
| clarify-declared | clarify_intent | s0 came from a `mark-step` sentinel and its `skip_reason` passes validation; the bare `WORKFLOW_MARK_STEP_clarify_intent_skipped` carries none, so it stays untrusted |
| confirmed-speculative | outline, detail | the latest `skip_verdict` after s0 is `confirm` |

Progress is a later step's `complete` or `skipped` event, excluding the events a reset batch writes
itself (origin `reset-sentinel`), so two resets in a row keep the trust. A trusted skip stays
`skipped` through the reset; a skipped step outside the skippable set refuses the reset. A refusal
lists only the exits that work for that step (`untrustedSkipExits`): `RESET_FROM_<step>` always,
`CONFIRM_<STAGE>=off` only where the flag waives the step, and `WORKFLOW_CONFIRM_<STAGE>` only when
the artifact's hash can be computed.

## Unreadable review record

An unreadable review record (any error but a missing file) is never read as "no round": the gate
asks with `decide-failed` and the reset handler refuses, naming the `<format>-review-rounds.jsonl` path.
