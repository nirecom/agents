| exit | `outline-plan` | `detail-plan` | `security-plan` / `security-code` / `test-review` |
|---|---|---|---|
| 2 ESCALATE (no accept CLI) | AskUserQuestion (`metadata.source=codex-review-loop.escalate`), then `/clarify-intent` (MOP-6). | Wait for the user's decision. | Follow the NEXT_HINT. |
| 6 HIGH_UNRESOLVED | AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`): `/clarify-intent` / accept / abort. | Same, with fix and re-run first. | As `detail-plan`. |
| 8 unchanged re-run after terminal | AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`): fix / abort. | Same. | Same (review-tests: or its sentinel). |
| 9 re-run after exit 6 without accept | Redo the exit 6 row; a HIGH closed in the ledger needs no accept, and an accept lapses at the next terminal exit. | Same. | Same. |
| 4 infrastructure failure | HALT; surface stderr verbatim. | Same. | Same. |
