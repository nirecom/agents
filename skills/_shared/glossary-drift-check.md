# Glossary Drift Check — Shared Procedure

## Deterministic check

- Get `<sid>` from the standalone command `bash "$AGENTS_MAIN_ROOT/bin/resolve-session-id"`.
- Run `node "$AGENTS_MAIN_ROOT/bin/check-glossary-drift" --session <sid> --step <step> --record` as a standalone command.
- `clarify_intent` / `outline` / `detail`: run it before the CPA-3 gate check of `skills/_shared/confirm-plan.md`.
- `review_tests` / `review_security` / `review_docs`: stage the targets first, and rerun it on every later commit that stages targets of the same step.
- Rerun it after any change to the artifact, the combined glossary, the intent glossary rows, or the check rules.
- On a `DRIFT` line, fix the artifact and rerun, or add the term to the intent glossary; no approval passes an unfixed finding.
- After changing the intent glossary, take the `clarify_intent` record and `CONFIRM_INTENT` again before rerunning the stopped check.
- After that approval, retake the `outline` and `detail` records already taken.
- Fix an `identifier context` finding by correcting the spelling, and a split identifier in prose by writing it as spelled, in backticks.

## Reviewer-raised drift

- Reviewers tag judgement drift per `skills/_shared/combined-glossary.md` (reviewer directives).
- Resolve a tagged concern by fixing the artifact or recording the term in the intent glossary.
- When the deterministic check finds no drift of the term, a tagged concern may close without a text change; give the reason.
- tests / code: count a concern holding `[glossary-drift ` as a gap / unresolved, never as rejected, whatever `concern-ledger reject` returns.
- tests: put it in the RT-5c warnings.
- code: keep it out of the all-rejected path.
- tests / code: stage the fix, then close the concern with `concern-ledger accept --id C<N> --reason R` while the ledger still exists.
- On `accept` exit 4, follow the cause it prints and rerun it.
- outline / detail: the planner closes it with `accepted(glossary-drift): <reason>`; the ledger rescans the draft and refuses while the term drifts.
- intent / docs: the user decides from the approval list.

## Approval list

- Put this list in the stage's approval presentation, one row per unfixed tagged concern.
  - Write `0` under the header when empty.

| Term | Finding | Claude's disposition |
|---|---|---|

- intent: concerns from the CI-4a self-review not reflected in intent.md.
- outline / detail: concerns in `<session-id>-outline-concerns-log.md` / `<session-id>-concerns-log.md` whose last planner disposition is not `accept and revise`.
- outline / detail, loop not converged: also those in `unresolved-concerns.json`.
- docs: concerns from the UD-4a self-review not reflected in the UD-4 proposal.
- docs: fix a tagged concern the review-docs reviewer raises, or list it in the review_docs completion report.
