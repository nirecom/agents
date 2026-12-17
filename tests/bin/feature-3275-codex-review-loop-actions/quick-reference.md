| Exit | Name | Orchestrator action |
|---|---|---|
| 0 | APPROVED | Write/confirm phase. |
| 1 | CONTINUE | Capture RAW → append round log → re-invoke planner with `model: PLANNER_MODEL`. |
| 2 | ESCALATE | Present concern summary → stop loop; per-format follow-up: exit-codes.md "Escalation by format". |
| 3 | codex CLI unusable | Run the four fallback steps of "Exit 3 = " above; the fallback round's exit code is handled by this table. |
| 4 | HALT | Surface stderr verbatim; do not fall back. |
| 6 | HIGH_UNRESOLVED | Present HIGH concern summary → stop loop; do not proceed to write/confirm. |
| 7 | FINALIZE_FAILED | HALT; surface `## Concern Ledger: FINALIZE-FAILED` line; do not emit sentinel. |
| 8 | re-invoked after terminal (every stage wrapper) | HALT; unchanged since last terminal exit — AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`) per "Escalation by format". |
| 9 | exit 6 termination, content changed but residual HIGH neither closed in the ledger nor accepted (every stage wrapper) | HALT; accept via `node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual"` (or `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` for review-tests) then re-run. |
