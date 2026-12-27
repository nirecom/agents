# Glossary Drift Check — Shared Procedure

## Deterministic check

- Get `<sid>` from the standalone command `bash "$AGENTS_MAIN_ROOT/bin/resolve-session-id"`.
- Run `node "$AGENTS_MAIN_ROOT/bin/check-glossary-drift" --session <sid> --step <step> --record` as a standalone command.
- `clarify_intent` / `outline` / `detail`: run it before the CPA-3 gate check of `skills/_shared/confirm-plan.md`.
- `review_tests` / `review_security` / `review_docs`: stage the targets first, and rerun it on every later commit that stages targets of the same step.
- Rerun it after any change to the artifact, the combined glossary, the intent glossary rows, or the check rules; an earlier grant never covers new inputs.
- On a `DRIFT` line, fix the artifact and rerun, or add the term to the intent glossary (CONFIRM_INTENT is taken again).
- Fix an `identifier context` finding by correcting the spelling, and a split identifier in prose by writing it as spelled, in backticks.
- To accept a finding unfixed, confirm via AskUserQuestion (`metadata.source=glossary-drift.accept-unfixed`), then emit the narrow `WORKFLOW_GLOSSARY_ACCEPTED` form the CLI prints.
- Use the term-only form (no identifiers) only when the user accepts every pending finding of that term.

## Reviewer-raised drift

- Reviewers tag judgement drift per `skills/_shared/combined-glossary.md` (reviewer directives).
- Resolve a tagged concern only by fixing the artifact, recording the term in the intent glossary, or a user-confirmed `WORKFLOW_GLOSSARY_ACCEPTED`.
- tests / code: count a concern holding `[glossary-drift ` as a gap / unresolved, never as rejected, whatever `concern-ledger reject` returns.
- tests: put it in the RT-5c warnings.
- code: keep it out of the all-rejected path.
- tests / code acceptance: confirm via AskUserQuestion (`metadata.source=glossary-drift.accept-unfixed`), then emit `WORKFLOW_GLOSSARY_ACCEPTED`.
- Then run `concern-ledger accept --id C<N> --reason R` while the ledger still exists.
- outline / detail: before the exit-1 re-delegation, confirm each unfixed tagged concern via AskUserQuestion (`metadata.source=glossary-drift.accept-unfixed`).
- On acceptance, emit `WORKFLOW_GLOSSARY_ACCEPTED` and name the concern in the re-delegation prompt, so the planner writes `accepted(glossary-drift): <reason>`.
- intent / docs: never emit `WORKFLOW_GLOSSARY_ACCEPTED` for a tagged concern; the user decides from the approval list.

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
