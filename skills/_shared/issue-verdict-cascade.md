# Issue Verdict Cascade (SSOT)

Evaluate the rules top to bottom; the first match decides.

## IC-C1 — reopen (highest priority)

- Ask of each candidate: does **one fix resolve this proposal and that candidate at the same time**? If the answer is yes for any, decide `reopen`.
- Differences in framing, wording, or scope description are never grounds for non-match.
- Symptom similarity alone must never carry a `reopen`: when the underlying causes differ, two separate fixes are needed, so fall through.
- `target` = the matching candidate's number.
- `children` / `related` are empty.
- When a matching candidate carries `closes_session: true`, prefer it and decide `fix-in-session` instead of `reopen`.

## IC-C2 — sub-of (attach to an existing meta parent)

- Among candidates with `relation_status: resolved`, when any has a parent with `parent_is_meta: true`, decide `sub-of`.
- `target` = that parent's number, the closest subject when several qualify.
- A candidate that is itself a meta parent may be the `target`.
- `children` / `related` are empty.

## IC-C3 — make-parent (group orphan candidates)

- Decide `make-parent` when two or more candidates with `relation_status: resolved` and `parent_number: null` can be treated as the same class.
- List them in `children`.
- `target` is `null`.

## IC-C4 — sibling / none

- `sibling` when a related candidate exists: list it in `related`; `target` is `null`.
- `none` when there is no relation: `target` is `null`, `children` / `related` are empty.

## same_fix — required on every verdict

Copy the value from the table; never re-judge it.

| verdict | same_fix |
|---|---|
| `reopen` | `true` |
| `fix-in-session` | `true` |
| `sub-of` | `false` |
| `make-parent` | `false` |
| `sibling` | `false` |
| `none` | `false` |

## Auxiliary rules

- Use candidate age only as a tie-break: closed > open, newer > older, smaller number > larger number.
- Judge by explainable evidence of content identity, with no numeric threshold.
- Never evaluate IC-C2 / IC-C3 for a candidate whose `relation_status` is not `resolved`.
- `reason` is one sentence that makes the matching rule identifiable and, when `same_fix` is `true`, the single fix that covers both identifiable too.
