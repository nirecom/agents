> Rubric read by `clarify-intent` at CI-3a.
> The caller emits the verdict in its own output.

Evaluate the interviewed scope against every signal below.
Signals measure structural decomposability, never task size.

## Decomposition Signals

| Signal ID | Trigger condition |
|---|---|
| D1-multi-deliverable | 2+ independently shippable deliverables, each with separately satisfiable acceptance criteria |
| D2-sequential-dep | A "merge A before starting B" ordering between parts of the scope |
| D3-orthogonal-subsystem | 2+ orthogonal subsystems, each independently reviewable, testable, and revertable |
| D4-distinct-risk | Parts with clearly different risk profiles that need separate revert units (e.g. schema migration + UI change) |
| D5-explicit-phasing | The user described the work in phases, milestones, or "first X, then Y" during the interview |

## Routing Rule

- 2+ signals → `wf-meta`: propose it with concrete named sub-deliverables.
- Switch to `wf-meta` only after confirmation via AskUserQuestion (`metadata.source=clarify-intent.wf-meta-confirm`).
- 0–1 signals → `wf-code`, silently.
- Parse failure or ambiguous context → `wf-code`.
- Zero PR history → evaluate from interview content alone.

## Output Format

Emit exactly one line:

- 2+ signals: `VERDICT: wf-meta | <comma-separated signal IDs>`
- Otherwise: `VERDICT: wf-code | none`

## Provenance Annotations

When the scope includes companion issues:

- Mark items from the original `closes_issues` `[origin: seed]`, and companion-added items `[origin: companion #<N>]`.
- Mark a signal ID that fires only on companion-sourced items `(companion-driven)`.
- When every triggered signal of a `wf-meta` verdict is `(companion-driven)`, keep the verdict and add this note to the proposal:
  "decomposition impact is companion-driven — removing the companion candidate(s) would return to wf-code."
