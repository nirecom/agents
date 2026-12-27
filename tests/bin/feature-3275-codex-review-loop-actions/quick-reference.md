| Exit | Name | Orchestrator action |
|---|---|---|
| 0 | APPROVED | Write/confirm phase. |
| 1 | CONTINUE | Capture RAW → append round log → re-invoke planner with `model: PLANNER_MODEL`. |
| 2 | ESCALATE | Present concern summary → stop loop; per-format follow-up: exit-codes.md "Escalation by format". |
| 3 | codex CLI unusable | Run the four fallback steps of "Exit 3 = " above; the fallback round's exit code is handled by this table. |
| 4 | HALT | Surface stderr verbatim; do not fall back. |
| 6 | HIGH_UNRESOLVED | Present HIGH concern summary → stop loop; do not proceed to write/confirm. |
| 7 | FINALIZE_FAILED | HALT; surface `## Concern Ledger: FINALIZE-FAILED` line; do not emit sentinel. |
| 8 | unchanged re-run after terminal | HALT; AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`) per "Escalation by format". |
| 9 | re-run after exit 6, residual HIGH open | HALT; close or accept the residual HIGH per "Escalation by format", then re-run. |
