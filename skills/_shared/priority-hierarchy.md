# Priority Hierarchy — Shared Protocol

Role layer over [`skills/_shared/priority-hierarchy/core.md`](priority-hierarchy/core.md).
Tag format: `skills/_shared/priority-hierarchy/tag.md`.
A concern that would override an upstream artifact is out of bounds, whoever raised it.

## Planner: rejecting upstream-contradicting concerns

- Reject an untagged concern that contradicts an upstream artifact in the `ROUND_RESPONSE` trailer as `reject: contradicts approved <intent|outline>`, citing the upstream section preserved.
- Never `reject:` a concern tagged `[glossary-drift `; resolve it per `skills/_shared/glossary-drift-check.md`.
- Never `reject:` a concern tagged `[upstream-inconsistency `; the user decides it per `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`.
  - On A or D, answer `accept and revise`.
  - On C, answer `accepted(upstream-inconsistency): <reason>`.
  - When a record resolved it, answer `accepted(upstream-inconsistency): course-correction <record path>`.
- In `review_tests` and `review_security`, the main session may also reject an untagged concern with `concern-ledger reject --reason "fails adoption condition: <why>"`.
  - Adoption conditions: `## Reporting minimum` of `skills/_shared/review-criteria.md`.

## Reviewer: do not reopen upstream decisions

- Suppress an untagged concern that would reopen a settled upstream decision, or downgrade it to LOW under the Accepted Tradeoffs of every stage.
- Report a deviation from a prior-step decision, an upstream contradiction or an upstream gap with the tag; never suppress a tagged concern.
