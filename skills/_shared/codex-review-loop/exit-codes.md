# Exit code → orchestrator action (SSOT) {#exit-code--orchestrator-action-ssot}

In a SKILL.md, link to these tables; never reproduce them.

## Escalation by format {#escalation-by-format}

Regenerate this table with `node "$AGENTS_MAIN_ROOT/bin/print-codex-review-loop-actions" --escalation-table`; never edit its rows.

| exit | `outline-plan` | `detail-plan` | `security-plan` / `security-code` / `test-review` |
|---|---|---|---|
| 2 ESCALATE (no accept CLI) | AskUserQuestion (`metadata.source=codex-review-loop.escalate`), then `/clarify-intent` (MOP-6). | Wait for the user's decision. | Follow the NEXT_HINT. |
| 6 HIGH_UNRESOLVED | AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`): `/clarify-intent` / accept / abort. | Same, with fix and re-run first. | As `detail-plan`. |
| 8 unchanged re-run after terminal | AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`): fix / abort. | Same. | Same (review-tests: or its sentinel). |
| 9 re-run after exit 6 without accept | Redo the exit 6 row; a HIGH closed in the ledger needs no accept, and an accept lapses at the next terminal exit. | Same. | Same. |
| 4 infrastructure failure | HALT; surface stderr verbatim. | Same. | Same. |

On exit 2 and 6, first present the concern summary and stop the loop.
Accept a residual HIGH with the `bin/accept-exit6-residual` command of the exit 6 NEXT_HINT; review-tests may use its sentinel instead.

Never create, edit, or delete a control file.
When a guard refuses a write, return to this table.

## Accepted-warning recovery {#accepted-warning-recovery}

An `in_progress` review_tests is accepted only on one of these `<CONTROL_DIR>` markers (line 2 = review-scope fingerprint at that exit):

- `test-review-terminal.txt` rc 2 / 6: line 2 is not checked.
- `test-review-terminal.txt` rc 3, `test-review-continuing.txt` rc 1, `test-review-unreviewed.txt`: line 2 must equal the current fingerprint.
- On rc 3, an owned `<session-id>-test-review-fallback-raw.md` newer than the marker recovers the fallback.
  - An older or absent raw is accepted as unreviewed.
- On rc 3 without an owned raw, a raw under an ambient workflow session id this session does not own refuses the accept.

Write the sentinel's reason as `step=review_tests kind=review-tests-warnings[ over-limit] <reason>` (`docs/architecture/claude-code/accept-sentinel-gate.md`).
`gate-refused` (refused reason) and `stale-evidence` (fingerprint mismatch) accept nothing.
review_tests stays as it was.

**Contract B — Public wrapper exit code** (Verdict = the exit carries a review verdict, so `bj_round_counts` journals the round):

| Public exit | Meaning | Verdict |
|---|---|---|
| 0 | APPROVED | yes |
| 1 | CONTINUE (NON_APPROVED_VERDICT) | yes |
| 2 | ESCALATE | yes |
| 3 | codex CLI unusable, or its review is void (`docs/architecture/claude-code/codex-reviewer-reading.md`) | no |
| 4 | wrapper, config, parser or review record failure | no |
| 5 | retired; treat as exit 4 | yes |
| 6 | HIGH_UNRESOLVED | yes |
| 7 | FINALIZE_FAILED | no |
| 8 | re-invoked after a terminal exit, content unchanged | no |
| 9 | re-invoked after exit 6, residual HIGH neither closed nor accepted | no |
| 11 | BASELINE_FAILED | no |
| 12 | OVER_LIMIT | no |

Beyond the NEXT_HINT:

- Exit 1: append the round log (step e), then re-invoke `PLANNER_AGENT` with `model: PLANNER_MODEL`.
- Exit 1 with `REASON=reentry-unreadable` or `REASON=reentry-limit` on stderr: no round ran; follow stderr instead of the NEXT_HINT.
- Exit 3: append `<ISO-timestamp> round=<N> codex unavailable: <stderr>` to `DEBUG_LOG`.
  - Emit nothing to chat.
- Exit 3: silently launch `REVIEWER_AGENT` subagent by the four fallback steps of `codex-review-loop.md` "Exit 3 = "; launch it on no other exit.
- Exit 4: append the diagnostic to `DEBUG_LOG`, abort the skill, fix the cause, and re-run.
- Exit 4 naming a `--reason` exit: run it only after the user approves via AskUserQuestion (`metadata.source=codex-review-loop.review-record-exit`).
- Exit 7: fix the cause and re-run; the ledger is intact.
- Stderr notice of a discarded legacy CC-fallback pending: re-run the review; that round was never counted.

### d.1. RAW_FILE names

Read `<N>` as is, never `- 1`: from `<CONTROL_DIR>/<format>-round-number.txt` on exit 1, from `<CONTROL_DIR>/<format>-last-round.txt` on exit 0 / 2 / 6 / 7.

| format | RAW_FILE, under `<PLANS_DIR>/` |
|---|---|
| `detail-plan` | `<session-id>-codex-round-<N>-raw.md` |
| `outline-plan` | `<session-id>-outline-codex-round-<N>-raw.md` |
| `security-plan` | `<session-id>-security-plan-codex-round-<N>-raw.md` |
| `test-review` | `<session-id>-test-review-codex-round-<N>-raw.md` |
| `security-code` | `<session-id>-security-code-codex-round-<N>-raw.md` |

### e. Round log

Before appending, run the pause check of [`upstream-inconsistency-pause.md`](upstream-inconsistency-pause.md).

Append to `CONCERNS_LOG`:

- `## Round <N> (<ISO-timestamp>)`
- `Verdict: <NON_APPROVED_VERDICT>`
- `Concerns (verbatim from codex):`, then the numbered concern lines
- `Planner's intended response (next round):`, then the `ROUND_RESPONSE` trailer of `PLANNER_AGENT`, verbatim
