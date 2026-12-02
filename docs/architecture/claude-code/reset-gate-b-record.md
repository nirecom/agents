# Reset Gate: B Record and Uncounted Resets

What and why for the #3170 change to the `WORKFLOW_RESET_FROM_<step>` gate
(`hooks/gate-reset-from-sentinel.js`). The gate itself and the step reentry limit (#3143) are
described in [settings/hooks.md](settings/hooks.md); this file owns the B record and which resets
count toward the limit.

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

Any doubt in reading the review state yields no record, and the structural ask stands.

## Consumption

When the gate skips the ask on a record, it records an `upstream_b_ask_skip` bound to the call's
`tool_use_id`; without that write the ask stands. The reset handler re-checks the record inside its
own append lock and refuses the reset when the record the gate stood on is no longer valid. An
applied reset records the record's `upstream_b_seq` on its `reset` event
(`hooks/workflow-mark/reset-handler/upstream-b.js`). Consuming any record of R consumes all of R,
so one B answer approves one reset. The step reentry limit ask still applies to that reset.

## Uncounted resets

A reset counts toward the step reentry limit only through the `step_reentry` events it writes, one
per complete step it returns to pending (`hooks/workflow-mark/reset-handler.js` `resetReentries`).
A reset that did not actually return a step to pending is therefore not counted:

- a reset whose write failed (refused, or an unreadable state) leaves no event;
- a successful no-op reset (every step in range already pending or skipped, such as a retry right
  after a reset) writes its `reset` event but no `step_reentry`.
