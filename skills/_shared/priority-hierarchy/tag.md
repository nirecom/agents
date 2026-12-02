# Plan Step Hierarchy — Tag

Tag format, recommend criteria and the planner objection block for `skills/_shared/priority-hierarchy/core.md`. `bin/lib/concern-ledger/upstream-tag.sh` and `bin/lib/concern-ledger/upstream-recommend.sh` enforce them.

## Tag format

- Write the tag on the concern line, right after `[SEV]`, on one line:
- `[upstream-inconsistency cause=<cause> recommend=<A|B|C> source=<intent|outline|detail|test-design>] section: <section heading> ; quote: «<upstream text, verbatim>» ; downstream: «<downstream place>» ; defect: <the contradiction or the gap> ; reason: <why this recommend>`
- Keep the fields in this fixed order; never write a field delimiter (` ; <name>: `) twice.
- Cause values (eight):
  - downstream deviations: `deviation-add`, `deviation-relax`, `deviation-remove`, `deviation-reinterpret`
  - the upstream contradicts itself: `upstream-conflict`
  - the upstream leaves a gap: `upstream-gap`
  - the upstream decision cannot be implemented as decided, or has a sound objection: `upstream-infeasible` (state the ground in `defect:`)
  - only the wording differs: `wording-only`
- For `upstream-conflict`, append the other side's text as ` ; quote2: «<upstream text, verbatim>»`.

## Recommend criteria

- A (revise the downstream to match the upstream) is the default; the first report of a `deviation-*` is A.
- B (return to the upstream plan step) only when you quote the upstream text and show its contradiction or gap; whoever recommends B carries that proof.
- `upstream-infeasible` defaults to B and is downgraded by the same quote check as `upstream-gap` / `upstream-conflict`.
- C (accept the downstream as is) only when the wording alone differs.
- Never recommend A for a concern of the same cycle and ID that already has an A record and comes back as `Cn: unresolved`; recommend B when the quote check passes, else C.

## Upstream objections

- A planner that must change an upstream requirement writes it under the draft H2 `## Upstream objections`, never silently in the body.
- One line per objection: `O<n>. source: <intent|outline> ; section: ## X ; quote: «<upstream text, verbatim>» ; defect: <why it cannot stand> ; reason: <what to change>`.
- An objection is identified as `O<n>`, distinct from the reviewer's `C<n>`; the user decides it like a B row.
- Remove an objection decided A in the next revision.
