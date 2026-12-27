# Plan Step Hierarchy — Tag

## Tag format

- Write the tag on the concern line, right after `[SEV]`, on one line, fields in this order:
- `[upstream-inconsistency cause=<cause> recommend=<A|B|C> source=<intent|outline|detail|test-design>] section: <heading> ; quote: «<text>» ; downstream: «<place>» ; defect: <gap> ; reason: <why>`
- `quote`: verbatim upstream text.
- `defect`: the contradiction or the gap.
- `reason`: why this recommend.
- Never write a field delimiter (` ; <name>: `) twice.
- Causes:
  - downstream deviations: `deviation-add`, `deviation-relax`, `deviation-remove`, `deviation-reinterpret`
  - the upstream contradicts itself: `upstream-conflict` (append the other side as ` ; quote2: «<verbatim>»`)
  - the upstream leaves a gap: `upstream-gap`
  - the upstream decision cannot be implemented as decided, or has a sound objection: `upstream-infeasible` (ground in `defect:`)
  - only the wording differs: `wording-only`

## Recommend criteria

- A (revise the downstream to match the upstream) is the default, and the first report of a `deviation-*` is A.
- B (return to the upstream plan step) only when you quote the upstream text and show its contradiction or gap.
- `upstream-infeasible` defaults to B, with the same proof.
- C (accept the downstream as is) only when the wording alone differs.
- Never recommend A again for a concern of the same cycle and ID that has an A record and comes back as `Cn: unresolved`; recommend B with that proof, else C.

## Upstream objections

- A planner that must change an upstream requirement writes it under the draft H2 `## Upstream objections`, never silently in the body.
- One line each: `O<n>. source: <intent|outline> ; section: ## X ; quote: «<verbatim>» ; defect: <why it cannot stand> ; reason: <what to change>`.
- Remove an objection decided A in the next revision.
