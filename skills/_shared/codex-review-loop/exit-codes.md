# Exit code → orchestrator action (SSOT) {#exit-code--orchestrator-action-ssot}

Two contracts govern exit codes. The internal contract (between `review-loop-verdict` and `run-codex-review-loop`) is never visible to SKILL callers; the public contract (between `run-codex-review-loop` and the SKILL orchestrator) is the authoritative interface. SKILL.md callers MUST NOT reproduce its tables — they reference them by link.

## Escalation by format {#escalation-by-format}

Regenerate this table with `node "$AGENTS_MAIN_ROOT/bin/print-codex-review-loop-actions" --escalation-table`; never edit its rows.

| exit | `outline-plan` | `detail-plan` | `security-plan` / `security-code` / `test-review` |
|---|---|---|---|
| 2 ESCALATE | Present the concern summary, stop the loop, confirm direction via AskUserQuestion (`metadata.source=codex-review-loop.escalate`), then re-clarify with `/clarify-intent` (MOP-6). No accept CLI. | Present the `review-loop-summarize-concerns` summary, stop the loop, wait for the user's decision. No accept CLI. | Only a round-cap refusal (no risk signal here): follow the NEXT_HINT. |
| 6 HIGH_UNRESOLVED | Present the summary, stop, ask with the last column's dialog: return to `/clarify-intent` / accept residual HIGH / abort. Accept as in the last column. | Present the summary, stop, ask with the last column's dialog: fix the plan and re-run / accept residual HIGH / abort. Accept as in the last column. | Present the summary, stop, AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`): fix and re-run / accept residual HIGH / abort. Accept → `node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual" --session <session-id> --format <outline-plan\|detail-plan\|security-plan\|security-code\|test-review> --reason "<text>"` (review-tests may use its sentinel instead). |
| 8 unchanged re-run after terminal | AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`): fix the content / abort. | Same. | Same (review-tests may emit its sentinel instead). |
| 9 re-run after exit 6 without accept | Return to the exit 6 accept step. A HIGH since closed in the ledger needs no accept (the wrapper releases the guard); an accept applies only to that exit 6 terminal and lapses when a new terminal is armed. | Same. | Same. |
| 4 infrastructure failure (incl. control-dir migration failure) | HALT; surface stderr verbatim. | Same. | Same. |

- At exit 2 / 6 / 9 the user may instead accept the open concerns (`outline`, `detail`, `review_security` only); `bin/codex-review-loop-next-action` prints the `REVIEW_RESIDUAL_ACCEPTED_<step>` form and what follows.
- The model never creates, edits, or deletes a control file; when a guard refuses a write, return to this table.

## Accepted-warning recovery {#accepted-warning-recovery}

An accepted warning releases a gate only when the review ended non-blocking and the acceptance is pinned to the review-scope manifest. test-review evidence (`<CONTROL_DIR>` markers: line 1 = rc, line 2 = review-scope fingerprint at that exit):

- `test-review-terminal.txt` rc 2 / 6 — judged on line 1 only (the wrapper may write an empty line 2).
- `test-review-unreviewed.txt` (RT-2 full selection; line 1 = `scope-full:<REASON>`; removed right before the wrapper launches the review) — line 2 must equal the current fingerprint; accepted as unreviewed.
- `test-review-terminal.txt` rc 3 — accept evidence only, never an exit-8 basis; line 2 must equal the current fingerprint, the raw verdict is not read: an owned `<session-id>-test-review-fallback-raw.md` newer than the marker recovers the fallback, a raw absent or older is accepted as unreviewed (refused while a raw sits under an unowned ambient wsid). Accepting adds no round.
- `test-review-continuing.txt` rc 1 (removed at the next wrapper start) — line 2 must equal the current fingerprint.
- A pin mismatch leaves review_tests `in_progress` (`stale-evidence`); otherwise accepting records the current manifest and drops the markers.
- The sentinel's reason must be `step=review_tests kind=review-tests-warnings[ over-limit] <reason>` (`docs/architecture/claude-code/accept-sentinel-gate.md`); a reason the gate refuses changes nothing (`gate-refused`).

**Contract A — Internal verdict exit code** (`review-loop-verdict` → `run-codex-review-loop`, internal only):

| Internal exit | Verdict | `run-codex-review-loop` action |
|---|---|---|
| 0 | APPROVED | Close the ledger's open rows (kept for re-entry) → public exit 0 |
| 1 | CONTINUE | hard-cap-gate recheck → public exit 1 (or escalated 2) |
| 2 | ESCALATE | Copy ledger to cap-snapshot + delete → public exit 2 |
| 4 | Arg error | public exit 4 |
| 6 | HIGH_UNRESOLVED | Finalize ledger (mode=terminal, not deleted) → public exit 6 |

**Contract B — Public wrapper exit code** (`run-codex-review-loop` → SKILL caller). Verdict says whether the exit carries a review verdict; `bj_round_counts` (`bin/lib/codex-review-loop/journal-gate.sh`) journals a round's concern journal rows only on a `yes` exit (#2020):

| Public exit | Meaning | Orchestrator action | Verdict |
|---|---|---|---|
| 0 | APPROVED | Return to caller for the write/confirm phase. | yes |
| 1 | NON_APPROVED_VERDICT (CONTINUE) | The wrapper persists `RAW_FILE` (step d.1) → append round log + planner trailer to `CONCERNS_LOG` (step e) → re-invoke `PLANNER_AGENT` with `model: PLANNER_MODEL`. | yes |
| 2 | ESCALATE (risk signal + ceiling) | Present concern summary → stop loop. The wrapper runs `review-loop-summarize-concerns --budget-remaining 0` with the cap-snapshot (step d.1). Sub-case: a round-cap refusal runs no reviewer, records nothing and carries no verdict; follow the NEXT_HINT. | yes |
| 3 | **codex CLI unusable** (SKIPPED / FAILED-other / verdict malformed) | Append `<ISO-timestamp> round=<N> codex unavailable: <stderr>` to `DEBUG_LOG`; **silently launch `REVIEWER_AGENT` subagent** by the four fallback steps of `codex-review-loop.md` "Exit 3 = "; the fallback round's exit code is handled by this table. Do NOT emit to chat. | no |
| 4 | **Wrapper / config / parser failure** (unset `AGENTS_MAIN_ROOT`, missing `core-principles.md`, missing arg, missing option value, missing binary, unrecognized status header, etc., including a control-dir migration failure — `ControlMigrationError`) | **HALT with blocking error.** Surface the wrapper's stderr verbatim to the user. Do **NOT** fall back to `REVIEWER_AGENT` (see the 3 vs 4 distinction below). Append diagnostic to `DEBUG_LOG` then abort the skill. Sub-case: a `--round` / `--force-round` that differs from the round derived from the review record exits 4 before any reviewer run. Review record sub-cases (`bin/review-rounds`): a preflight failure, a crash included, starts no round (a reentry refusal exits 1 instead, with `REASON=reentry-unreadable` or `REASON=reentry-limit`); a legacy CC-fallback pending is discarded with a stderr notice (its round was never counted — re-run the review); a fallback round that does not complete exits 4 with no round counted; a leftover inflight or a committed round missing from the record prints its exits (fix and re-run / `accept-gap`) — run a `--reason` exit only after the user approves it via AskUserQuestion (`metadata.source=codex-review-loop.review-record-exit`). | no |
| 5 | Retired AUTO_EXTEND (#3143): no wrapper emits it; `bj_round_counts` still counts it. | Treat as exit 4. | yes |
| 6 | **HIGH_UNRESOLVED** — budget ceiling with unresolved HIGH concerns and no risk signal | Present unresolved HIGH concern summary → stop loop; do not proceed to the write/confirm phase. The wrapper runs `review-loop-summarize-concerns --budget-remaining 0` with the live ledger (not a cap-snapshot — the ledger is finalized but not deleted). After fixing a HIGH, close it with `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger-confirm-fixed" --format <ledger-format> --session <session-id> --ids C<N>[,...]` (codex confirms; exit 0 all resolved, 1 some open); never `reject` a fixed HIGH. | yes |
| 7 | **FINALIZE_FAILED** — the unresolved-concerns artifact could not be written | **HALT.** Surface the `## Concern Ledger: FINALIZE-FAILED` line (it names the recovered ledger copy) and the would-be verdict it replaced. Do NOT emit the step's completion sentinel and do NOT fall back to `REVIEWER_AGENT`. Re-run after fixing the cause; the ledger is intact. | no |
| 8 | **every stage wrapper** — re-invoked after a terminal exit with the reviewed content unchanged | **HALT.** The terminal guard detected no change in the reviewed-content fingerprint since the last terminal exit. | no |
| 9 | **every stage wrapper** — exit 6 termination occurred; content changed but residual HIGH neither closed in the ledger nor accepted; re-run blocked | **HALT.** First, for each HIGH that is fixed, run `bin/concern-ledger-confirm-fixed` (see exit 6) and re-run. Only for a HIGH left unfixed on purpose, accept the residual HIGH via AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`), then run `node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual" --session <session-id> --format <format> --reason "<text>"` (for review-tests, the `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` exit of `skills/review-tests/SKILL.md` `## Rules`, whose ask dialog replaces this one) before re-running. | no |

**Exit 10 (review-tests wrapper only, outside Contract B):** `EXIT_EMPTY_SCAN_SCOPE` — the scan scope (merge base to the worktree, uncommitted changes included) lists no changed file; recorded as codex exit 10, no reviewer runs, never journaled. **HALT** without a sentinel; tell the user there is nothing to review (review-tests SKILL.md RT-3).

**Critical distinction (public exits 3 vs 4):** neither yields a usable verdict, but they need opposite responses. Exit 3 means codex could not perform → fall back to the local reviewer. Exit 4 means the wrapper / config / parser is broken → a fallback would hide it; fix the cause and re-run.

### d.1. Raw-codex persistence (on exit 1, 2, and 6)

The stage wrapper's post-round (`bin/lib/codex-review-loop/post-round.sh`) writes the wrapper stdout between `<!-- begin-codex-output -->` and `<!-- end-codex-output -->` to `RAW_FILE` on exit 1, 2 and 6; on exit 2 and 6 it also writes the concern summary and the check-finalized result that `bin/codex-review-loop-next-action` shows. Exception: a round-cap refusal (exit 2) keeps the summary and a `failed` check, else writes only `round-cap`. Exit 0 deletes both. An existing RAW_FILE is NOT overwritten; `<N>` is unique, so a collision is a contract violation.

`<N>` source:
- Terminal exits (0, 2, 6, 7 for all formats): read `<CONTROL_DIR>/<format>-last-round.txt` (written by the wrapper's `_srn_terminate` path).
- Continuing exit (1 for all formats): read `<CONTROL_DIR>/<format>-round-number.txt` (the counter survives).
- `<CONTROL_DIR>`: the path printed by `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
- Both files hold the round itself; no `- 1`.

**RAW_FILE naming by format** (all paths relative to `<PLANS_DIR>/`):

| format | RAW_FILE pattern |
|---|---|
| `detail-plan` | `<session-id>-codex-round-<N>-raw.md` |
| `outline-plan` | `<session-id>-outline-codex-round-<N>-raw.md` |
| `security-plan` | `<session-id>-security-plan-codex-round-<N>-raw.md` |
| `test-review` | `<session-id>-test-review-codex-round-<N>-raw.md` |
| `security-code` | `<session-id>-security-code-codex-round-<N>-raw.md` |

### e. Symmetric round log + planner-response trailer

Before appending, run the upstream-inconsistency pause check ([`upstream-inconsistency-pause.md`](upstream-inconsistency-pause.md)); a pause stops the loop for the user's decision.

Append to `CONCERNS_LOG`: a `## Round <N> (<ISO-timestamp>)` header, `Verdict: <NON_APPROVED_VERDICT>`, a `Concerns (verbatim from codex):` block with numbered concern lines, and `Planner's intended response (next round):` followed by the verbatim `ROUND_RESPONSE` trailer from `PLANNER_AGENT`.

## Outcomes

- Public exit 0 → return to caller for the write/confirm phase.
- Public exit 1 → caller increments revision-round counter; re-invokes `PLANNER_AGENT`.
- Public exit 2 → caller presents concern summary and stops the loop.
- Public exit 3 → caller silently runs one `REVIEWER_AGENT` fallback round through the wrapper.
- **Public exit 4 → caller HALTS with blocking error; no fallback.**
- **Public exit 6 → caller presents unresolved HIGH concern summary and stops the loop; no write/confirm phase.**
- **Public exit 7 → caller HALTS, withholds the completion sentinel, and reports the FINALIZE-FAILED line.**
- **Public exit 9 → caller HALTS; per Contract B confirm each fixed HIGH, accept (`accept-exit6-residual`) only one left unfixed on purpose, re-run.**

## Rationale: why a wrapper and not prose

Prose ordering let an orchestrator skip step c (invoking `REVIEWER_AGENT` without `review-plan-codex`) undetected.
The wrapper makes the codex path the only sanctioned entry point; a `REVIEWER_AGENT` invocation is justified ONLY by exit 3, and exit 4 forbids it.
