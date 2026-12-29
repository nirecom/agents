# Glossary Check — Tagged Concerns

How a reviewer's glossary-drift concern is marked, and what closes it. Split out of
[glossary-check.md](../glossary-check.md#tagged-concerns); the code is `bin/lib/concern-ledger/drift-tag.sh`.

Reviewers start every glossary-drift concern with `[glossary-drift term=<term>]` right after `[SEV]`,
never at line start. A tag, not a severity, marks drift — intent Accepted Tradeoff "drift is marked by a tag,
not by HIGH"; a reviewer forgetting the tag is accepted — "a forgotten tag is tolerated".

## Closing rule

- Recognition: the prefix `[glossary-drift ` anywhere in the text; the term is read with
  `\[glossary-drift term=([^]|]+)\]`.
- `cl_guard_reject` returns 4 for a tagged concern, unconditionally: a tagged concern is never rejected.
- `cl_accept` closes a tagged concern only (rc 2 when untagged), and only when
  `bin/check-glossary-ledger-rescan` exits 0. Every other result is rc 4. It writes the label `accepted(glossary-drift)`.

## Rescan

`bin/check-glossary-ledger-rescan --session <sid> --format <format> --term <term>` (#3314) scans the text
again for that one term, so a concern closes on what the text says now, not on a stored approval. It
exits 0 no drift, 1 still drifting, 2 undecided (the cause and the way out go to stderr), and writes no state.

- **Range.** outline and detail scan the R-A range. review_tests and review_security scan the branch
  from its merge-base to the index, because the staged files alone read as clean once the drift is
  committed; an unstaged or untracked file of the step makes the result undecided.
- **Checkout.** The session's worktree. The start directory is used only before a worktree is recorded
  (outline and detail) or while worktree enforcement is lifted, and stderr then names it: a silent
  fallback would scan main and close a concern that still drifts.

## Per step

- **outline / detail.** The planner directive forbids `reject:` for a tagged concern and offers
  `accepted(glossary-drift): <reason>` once the text no longer drifts. A concern closed without a text
  change is listed, with its reason, when the plan is presented for approval.
- **tests / code.** Triage (RT-4a / RCS-3) counts a tagged concern as unresolved whatever reject
  returns. After ESCALATE deletes the ledger (APPROVED keeps it, its open rows closed), reject returns 1,
  and the existing terminal paths apply: RT-5c warnings with `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED`,
  or the code escalation path.
- **intent / docs.** These steps have no ledger; the findings reach the user on the approval list.

The approval list (term, finding, Claude's handling) covers intent, outline, detail and docs; it enters
through `confirm-plan.md` and `update-docs` UD-4a / UD-5. The full procedure:
[glossary-drift-check.md](../../../../skills/_shared/glossary-drift-check.md).
