# Exit code → orchestrator action (SSOT) {#exit-code--orchestrator-action-ssot}

Two contracts govern exit codes. The internal contract (between `review-loop-verdict` and `run-codex-review-loop`) is never visible to SKILL callers; the public contract (between `run-codex-review-loop` and the SKILL orchestrator) is the authoritative interface.

## Escalation by format {#escalation-by-format}

| exit | `outline-plan` | `detail-plan` | `security-plan` / `security-code` / `test-review` |
|---|---|---|---|
| 2 ESCALATE | Present the concern summary, stop the loop, confirm direction via AskUserQuestion (`metadata.source=codex-review-loop.escalate`), then re-clarify with `/clarify-intent` (MOP-6). No accept CLI. | Present the `review-loop-summarize-concerns` summary, stop the loop, wait for the user's decision. No accept CLI. | Not applicable (no risk signal). |
| 6 HIGH_UNRESOLVED | Present the summary, stop, ask with the last column's dialog: return to `/clarify-intent` / accept residual HIGH / abort. Accept as in the last column. | Present the summary, stop, ask with the last column's dialog: fix the plan and re-run / accept residual HIGH / abort. Accept as in the last column. | Present the summary, stop, AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`): fix and re-run / accept residual HIGH / abort. Accept → `node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual" --session <session-id> --format <outline-plan\|detail-plan\|security-plan\|security-code\|test-review> --reason "<text>"` (review-tests may use its sentinel instead). |
| 8 unchanged re-run after terminal | AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`): fix the content / abort. | Same. | Same (review-tests may emit its sentinel instead). |
| 9 re-run after exit 6 without accept | Return to the exit 6 accept step. A HIGH since closed in the ledger needs no accept (the wrapper releases the guard); an accept applies only to that exit 6 terminal and lapses when a new terminal is armed. | Same. | Same. |
| 4 infrastructure failure (incl. control-dir migration failure) | HALT; surface stderr verbatim. | Same. | Same. |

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
| 0 | APPROVED | Delete ledger → public exit 0 |
| 1 | CONTINUE | hard-cap-gate recheck → public exit 1 (or escalated 2) |
| 2 | ESCALATE | Copy ledger to cap-snapshot + delete → public exit 2 |
| 4 | Arg error | public exit 4 |
| 6 | HIGH_UNRESOLVED | Finalize ledger (mode=terminal, not deleted) → public exit 6 |

**Contract B — Public wrapper exit code** (`run-codex-review-loop` → SKILL caller). Verdict says whether the exit carries a review verdict; `bj_round_counts` (`bin/lib/codex-review-loop/journal-gate.sh`) journals a round's concern journal rows only on a `yes` exit (#2020):

| Public exit | Meaning | Orchestrator action | Verdict |
|---|---|---|---|
| 0 | APPROVED | Return to caller for the write/confirm phase. | yes |
| 1 | NON_APPROVED_VERDICT (CONTINUE) | Capture stdout to `RAW_FILE` (step d.1) → append round log + planner trailer to `CONCERNS_LOG` (step e) → re-invoke `PLANNER_AGENT` with `model: PLANNER_MODEL`. | yes |
| 2 | ESCALATE (risk signal + ceiling) | Present concern summary → stop loop. Invoke `review-loop-summarize-concerns --budget-remaining 0` per MOP-6 / MDP-6. | yes |
| 3 | **codex CLI unusable** (SKIPPED / FAILED-other / verdict malformed) | Append `<ISO-timestamp> round=<N> codex unavailable: <stderr>` to `DEBUG_LOG`; **silently launch `REVIEWER_AGENT` subagent** by the four fallback steps of `codex-review-loop.md` "Exit 3 = "; the fallback round's exit code is handled by this table. Do NOT emit to chat. | no |
| 4 | **Wrapper / config / parser failure** (unset `AGENTS_MAIN_ROOT`, missing `core-principles.md`, missing arg, missing option value, missing binary, unrecognized status header, etc., including a control-dir migration failure — `ControlMigrationError`) | **HALT with blocking error.** Surface the wrapper's stderr verbatim to the user. Do **NOT** fall back to `REVIEWER_AGENT` — exit 4 means the enforcement infrastructure itself is broken, and silent fallback would hide that. Append diagnostic to `DEBUG_LOG` then abort the skill. Sub-case: a `--round` / `--force-round` that differs from the round derived from the review record exits 4 before any reviewer run. Review record sub-cases (`bin/review-rounds`): a preflight failure, a crash included, starts no round (a reentry refusal exits 1 instead, with `REASON=reentry-unreadable` or `REASON=reentry-limit`); a legacy CC-fallback pending is discarded with a stderr notice (its round was never counted — re-run the review); a fallback round that does not complete exits 4 with no round counted; a leftover inflight or a committed round missing from the record prints its exits (fix and re-run / `accept-gap`) — run a `--reason` exit only after the user approves it via AskUserQuestion (`metadata.source=codex-review-loop.review-record-exit`). | no |
| 6 | **HIGH_UNRESOLVED** — budget ceiling with unresolved HIGH concerns and no risk signal | Present unresolved HIGH concern summary → stop loop; do not proceed to the write/confirm phase. Invoke `review-loop-summarize-concerns --budget-remaining 0` with the live ledger (not a cap-snapshot — the ledger is finalized but not deleted). After fixing a HIGH, close it with `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger-confirm-fixed" --format <ledger-format> --session <session-id> --ids C<N>[,...]` (codex confirms; exit 0 all resolved, 1 some open); never `reject` a fixed HIGH. | yes |
| 7 | **FINALIZE_FAILED** — the unresolved-concerns artifact could not be written | **HALT.** Surface the `## Concern Ledger: FINALIZE-FAILED` line (it names the recovered ledger copy) and the would-be verdict it replaced. Do NOT emit the step's completion sentinel and do NOT fall back to `REVIEWER_AGENT`. Re-run after fixing the cause; the ledger is intact. | no |
| 8 | **every stage wrapper** — re-invoked after a terminal exit with the reviewed content unchanged | **HALT.** The terminal guard detected no change in the reviewed-content fingerprint since the last terminal exit. | no |
| 9 | **every stage wrapper** — exit 6 termination occurred; content changed but residual HIGH neither closed in the ledger nor accepted; re-run blocked | **HALT.** First, for each HIGH that is fixed, run `bin/concern-ledger-confirm-fixed` (see exit 6) and re-run. Only for a HIGH left unfixed on purpose, accept the residual HIGH via AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`), then run `node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual" --session <session-id> --format <format> --reason "<text>"` (for review-tests, the `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` exit of `skills/review-tests/SKILL.md` `## Rules`, whose ask dialog replaces this one) before re-running. | no |

**Exit 10 (review-tests wrapper only, outside Contract B):** `EXIT_EMPTY_SCAN_SCOPE` — the scan scope (merge base to the worktree, uncommitted changes included) lists no changed file; recorded as codex exit 10, no reviewer runs, never journaled. **HALT** without a sentinel; tell the user there is nothing to review (review-tests SKILL.md RT-3).

**Note: exit 6 means HIGH_UNRESOLVED in both contracts** — internal exit 6 (from `review-loop-verdict`) maps directly to public exit 6; the meaning is the same in both directions.

**Critical distinction (public exits 3 vs 4):** exit 3 and exit 4 look superficially similar (neither produced a usable verdict) but require opposite responses. Exit 3 is "codex was given a fair chance and could not perform" → graceful degradation to the local reviewer is correct. Exit 4 is "the wrapper / config / parser is broken" → the local reviewer fallback would let the broken pipeline keep running silently. Fix the underlying problem (set the env var, install the missing binary, restore `core-principles.md`, etc.) and re-run.

SKILL.md callers MUST NOT reproduce this table — they reference it by link.

### d.1. Raw-codex persistence (on exit 1, 2, and 6)

Extract content between `<!-- begin-codex-output -->` and `<!-- end-codex-output -->` from the captured wrapper stdout and write to `RAW_FILE`. RAW is persisted for exit 1 (CONTINUE), exit 2 (ESCALATE), and exit 6 (HIGH_UNRESOLVED). If a RAW_FILE with the same name already exists it is NOT overwritten — `<N>` uniqueness ensures collision is a contract violation.

`<N>` source:
- Terminal exits (0, 2, 6, 7 for all formats): read `<CONTROL_DIR>/<format>-last-round.txt` (written by the wrapper's `_srn_terminate` path).
- Continuing exit (1 for all formats): read `<CONTROL_DIR>/<format>-round-number.txt` (the counter survives).
- `<CONTROL_DIR>`: the path printed by `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
- No arithmetic (`- 1`) is needed — both files hold the actual round number directly.

**RAW_FILE naming by format** (all paths relative to `<PLANS_DIR>/`):

| format | RAW_FILE pattern |
|---|---|
| `detail-plan` | `<session-id>-codex-round-<N>-raw.md` |
| `outline-plan` | `<session-id>-outline-codex-round-<N>-raw.md` |
| `security-plan` | `<session-id>-security-plan-codex-round-<N>-raw.md` |
| `test-review` | `<session-id>-test-review-codex-round-<N>-raw.md` |

### e. Symmetric round log + planner-response trailer

Before appending, run the upstream-inconsistency pause check ([`upstream-inconsistency-pause.md`](upstream-inconsistency-pause.md)); a pause stops the loop for the user's decision.

Append to `CONCERNS_LOG`: a `## Round <N> (<ISO-timestamp>)` header, `Verdict: <NON_APPROVED_VERDICT>`, a `Concerns (verbatim from codex):` block with numbered concern lines, and `Planner's intended response (next round):` followed by the verbatim `ROUND_RESPONSE` trailer from `PLANNER_AGENT`.

## Outcomes

- Public exit 0 → return to caller for the write/confirm phase (APPROVED).
- Public exit 1 → caller increments revision-round counter; re-invokes `PLANNER_AGENT`.
- Public exit 2 → caller presents concern summary and stops the loop (ESCALATE path).
- Public exit 3 → caller silently runs one `REVIEWER_AGENT` fallback round through the wrapper.
- **Public exit 4 → caller HALTS with blocking error; no fallback.**
- **Public exit 6 → caller presents unresolved HIGH concern summary and stops the loop (HIGH_UNRESOLVED path); does not proceed to write/confirm phase.**
- **Public exit 7 → caller HALTS, withholds the completion sentinel, and reports the FINALIZE-FAILED line.**
- **Public exit 9 → caller HALTS: exit 6 termination occurred and content changed, but residual HIGH is neither closed in the ledger nor accepted; confirm each fixed HIGH with `bin/concern-ledger-confirm-fixed` first, and only for one left unfixed on purpose accept it (`node "$AGENTS_MAIN_ROOT/bin/accept-exit6-residual"`, or `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` for review-tests) then re-run.**

## Rationale: why a wrapper and not prose

Prose ordering let an orchestrator skip step c (invoking `REVIEWER_AGENT` without `review-plan-codex`) undetected.
The wrapper makes the codex path the only sanctioned entry point; a `REVIEWER_AGENT` invocation is justified ONLY by exit 3, and exit 4 forbids it.
