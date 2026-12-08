# Codex Review Loop — Shared Protocol

Used by `make-outline-plan` MOP-5, `make-detail-plan` MDP-5, `review-plan-security` RPS-2, and `review-tests` RT-3. The mechanical
parts (context build → codex invocation → verdict parse) are enforced by the
`bin/run-codex-review-loop` wrapper.

The round is derived by the wrapper from the review record (`bin/review-rounds next-round`); every codex loop is capped at a total of 2 rounds, with no extension round.

ACCEPTED_TRADEOFFS_FILE is resolved by `bin/resolve-accepted-tradeoffs-file` from the suffix chain below into one merged file in the control dir holding every stage's Accepted Tradeoffs (fallback: the first readable chain member); a non-zero exit reaches the caller as exit 4.

## Parameters (caller supplies)

| Parameter | outline value | detail value |
|---|---|---|
| FORMAT | `outline-plan` | `detail-plan` |
| RAW_FILE | `<PLANS_DIR>/<session-id>-outline-codex-round-<N>-raw.md` | `<PLANS_DIR>/<session-id>-codex-round-<N>-raw.md` |
| CONCERNS_LOG | `<PLANS_DIR>/<session-id>-outline-concerns-log.md` | `<PLANS_DIR>/<session-id>-concerns-log.md` |
| DEBUG_LOG | `<PLANS_DIR>/<session-id>-outline-debug.log` | `<PLANS_DIR>/<session-id>-detail-debug.log` |
| CAP | 2 | 2 |
| PLANNER_AGENT | `outline-planner` | `detail-planner` |
| PLANNER_MODEL | `model=` from MOP-2 | `model=` from MDP-3 |
| REVIEWER_AGENT | `outline-reviewer` | `detail-reviewer` |
| ACCEPTED_TRADEOFFS_FILE | merged file of `intent` | merged file of `outline` → `intent` |
| NON_APPROVED_VERDICT | `MISSING_ALTERNATIVE:` or `NEEDS_REVISION` | `NEEDS_REVISION` |

## Parameters (review-only formats)

| Parameter | security-plan | test-review | pm-review |
|---|---|---|---|
| FORMAT | `security-plan` | `test-review` | `pm-review` |
| RAW_FILE | `<PLANS_DIR>/<session-id>-security-plan-codex-round-<N>-raw.md` | `<PLANS_DIR>/<session-id>-test-review-codex-round-<N>-raw.md` | (none — the PM's peer-ack) |
| CONCERNS_LOG | `<PLANS_DIR>/<session-id>-security-plan-concerns-log.md` | `<PLANS_DIR>/<session-id>-test-review-concerns-log.md` | (none) |
| DEBUG_LOG | `<PLANS_DIR>/<session-id>-security-plan-debug.log` | `<PLANS_DIR>/<session-id>-test-review-debug.log` | (none) |
| CAP | 2 | 2 | 2 |
| PLANNER_AGENT | (none — review-only) | (none — review-only) | (none — review-only) |
| PLANNER_MODEL | (none — review-only) | (none — review-only) | (none — review-only) |
| REVIEWER_AGENT | `plan-security-reviewer` | `test-reviewer` | the assigned PM session (pm-pre-pr-contact.md `## Review request`) |
| ACCEPTED_TRADEOFFS_FILE | merged file of `outline` → `intent` | merged file of `detail` → `outline` → `intent` | (none) |
| NON_APPROVED_VERDICT | `NEEDS_REVISION` | `NEEDS_REVISION` | `NOT_OK` |

`pm-review` is not a codex loop: its rounds are the request rows of `bin/review-rounds append --format pm-review`; CAP is 2 non-OK rounds with no extension round (#3143); a round ended by the PM's OK does not count (#3225).

## Round-continuing review-only formats

`security-plan`, `test-review`, and `security-code` have no PLANNER_AGENT.
CAP=2 — the same cap as the planner formats (#3143): a total of 2 rounds; a round-3 run stops with exit 2 before the reviewer is launched.
A NON_APPROVED_VERDICT (exit 1) is round-continuing: the caller addresses the concerns, then re-invokes the skill for the next round. The round is derived from the review record, so the re-invocation is counted as round 2, never a fresh round 1.
`review-tests` fires `WORKFLOW_REVIEW_TESTS_WARNINGS` on the terminal exits; `review-plan-security` presents concerns and proposes mitigations; `review-code-security` re-runs its reviewer.
Exit 0 = APPROVED (review-tests fires `WORKFLOW_REVIEW_TESTS_COMPLETE`).
Exit 2 / 6 CAN occur under the unified cap (ESCALATE, HIGH_UNRESOLVED); exit 5 (AUTO_EXTEND) no longer exists (#3143).
Exit 3 = codex CLI unusable → the CC REVIEWER_AGENT fallback is one counted, capped round of the loop (`security-code` keeps its own `security-scanner` re-run via `--prestaged-report`), four standalone steps with the same exports (review-tests wraps them in `scripts/run-fallback-review.sh`):
1. Run the stage wrapper with `--fallback-brief`; its stdout (`FALLBACK_ROUND`, and the prior findings from round 2) goes verbatim into the REVIEWER_AGENT prompt, with the `bin/resolve-accepted-tradeoffs-file` path of the format's chain as the Accepted Tradeoffs file.
2. Silently launch REVIEWER_AGENT. 3. Write its output via the Write tool to `<PLANS_DIR>/<session-id>-{outline,detail,security-plan,test-review}-fallback-raw.md`.
4. Run the stage wrapper with `--prestaged-report <that file> --prestaged-producer <REVIEWER_AGENT> --prestaged-exec PERFORMED`, and handle its exit code by the table below (`INPUT_ERROR <path>` → exit 4).
Every REVIEWER_AGENT (and `security-scanner`) launch passes `model:` = the `model=` line of `node "$AGENTS_MAIN_ROOT/bin/resolve-role-model" --role reviewer`.
Every such prompt carries the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section; the `security-scanner` JSON prompt carries it under the `dispatch_directive` key.
Every REVIEWER_AGENT prompt also says to write, as the last line after `<!-- end-codex-output -->`, `BOUNDARY_VERSION: <the Version: value of the fetched block's ## Threat boundary section>`; the `security-scanner` JSON prompt sets the `boundary_version_echo` key instead (#2020: an echo that does not match the wrapper's record journals the round as `unknown`).
Exit 4 = HALT — same as Contract B; no fallback.

## FORMAT vs LEDGER_FORMAT

Two distinct tokens, resolved per `FORMAT` in `bin/lib/codex-review-loop/format-params.sh`:

- `FORMAT` (the loop label: `outline-plan`, `detail-plan`, `security-plan`, `test-review`, `security-code`) selects the reviewer, the CAP, the round-number/last-round files, and the built-marker.
- `LEDGER_FORMAT` (the `--format` token passed to `bin/concern-ledger`) selects the concern-ledger file family (ledger, delta, unresolved-concerns, cap-snapshot, finalize paths). For the four planner/review-only formats it equals `FORMAT`; for `security-code` it is `review-security-shared`, the ledger shared with `review-code-codex` and `security-scanner`.

## Round Counter (ROUND_NUMBER)

`ROUND_NUMBER` is derived from the review record (`bin/review-rounds next-round`), never tracked by the caller.

- Every stage runs the unified CAP=2 budget: ROUND_NUMBER reaches 2 on the second review, and round 2 is the last — a round-3 run exits 2 before the reviewer is launched, with no row recorded.

`bin/run-codex-review-loop` mirrors the round at `<CONTROL_DIR>/<format>-round-number.txt` (`<CONTROL_DIR>` = output of `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`); stage wrappers do not touch it, and the record wins over a stale file. `--round` is optional; when given it must equal the derived round (exit 4 otherwise). The file is deleted on terminal verdicts (exit 0/2/6 for all formats) and `<CONTROL_DIR>/<format>-last-round.txt` is written with the final round value. It persists on CONTINUE (exit 1 for every format, review-only included — #2276 S9-c). On infrastructure failure (exit 3/4/7) the counter is rolled back to its pre-call value, so the exit-3 fallback's prestaged ADVANCE consumes that round; a fallback round that is not recorded is undone whole (counter, ledger, record).

`--force-round <N>` is held to the same rule: it announces itself on stderr and is accepted only when it equals the derived round. No shipped skill caller uses it; the flag is reserved for manual recovery from a corrupt counter and for test harnesses that need to start at an arbitrary round.

## Concern-ID Ledger

`bin/run-codex-review-loop` maintains a per-session ledger at `<CONTROL_DIR>/<ledger_format>-concern-ledger.txt` (LEDGER_FORMAT, resolved per FORMAT — see "FORMAT vs LEDGER_FORMAT"). Its round is the derived one ("Round Counter (ROUND_NUMBER)").

Schema, lifecycle states, binding tiers, and the category vocabulary: `skills/_shared/concern-ledger.md` (SSOT). Full concern text is stored verbatim (no truncation).

- Round 1: assigns C1, C2, … to each concern; rewrites the forwarded reviewer output so concerns appear as `C<N>. [<SEV>] …`; writes ledger at the end of Round 1 processing.
- Round 2+: validates each `C<N>:` reference against the ledger; drops unknown IDs from forwarded output and emits a stderr warning `run-codex-review-loop: discarded new concern IDs in round N: C5, C6`; tallies residual severity from ledger for unresolved concerns.
- Missing ledger at Round 2 (e.g. a round derived from legacy record rows): exits 2 (ESCALATE) with a `has no concern ledger to carry` diagnostic (no silent recreation).

The Round 2+ codex prompt in `bin/review-plan-codex` is switched to Cn-reference form via `--round 2 --ledger <path>`. Applies to both `--format detail-plan` and `--format outline-plan`.

The ledger is deleted on APPROVED (exit 0) and ESCALATE (exit 2), and persists across CONTINUE (exit 1). HIGH_UNRESOLVED (exit 6) does not delete the ledger — it is finalized with mode=terminal and remains on disk.

Before the ledger is dropped on an ending that never converged (ESCALATE, or CONTINUE at the cap), the wrapper finalizes it into `<CONTROL_DIR>/<format>-unresolved-concerns.json`. That write is fail-CLOSED: when it does not succeed the wrapper returns exit 7 instead of the would-be verdict, so no caller emits its completion sentinel over concerns nobody can read.

Within the wrapper, `bash "$AGENTS_MAIN_ROOT/bin/review-loop-verdict" <round> <high> <medium> <low> [--cap N] [--risk-signal <value>]` is invoked on every non-APPROVED reviewer verdict; the wrapper passes its own CAP through so the decision point (`round < CAP` → CONTINUE) tracks the unified cap. Its decision overrides the raw reviewer verdict for exit-code selection (internal contract): APPROVED→0, CONTINUE→1, ESCALATE→2, HIGH_UNRESOLVED→6, arg error→4. The wrapper then converts internal exit codes to public exit codes before returning to the caller (see Contract B below).

## Per-round protocol

While a round is in flight, the caller MAY read the already-frozen upstream plan artifacts (intent / outline) to pre-check scope coverage — never the round's own output files (SC-W — `skills/_shared/subagent-concurrency.md`).

### a. Write planner output to final artifact

The planner writes its output to `<PLANS_DIR>/<session-id>-{outline,detail}.md` via the Write tool. `assemble-mandatory.sh` later overwrites this same file in place to inject the mandatory sections.

### b/c/d. Invoke wrapper (single Bash call)

Each caller skill invokes its own per-skill extraction script (Bash tool):
- `skills/make-detail-plan/scripts/run-codex-review-loop.sh` (detail stage)
- `skills/make-outline-plan/scripts/run-codex-review-loop.sh` (outline stage)
- `skills/review-plan-security/scripts/run-codex-review-loop.sh` (security-plan stage)
- `skills/review-tests/scripts/run-codex-review-loop.sh` (test-review stage)

Each script reads from the environment:
- Required: `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR`
- Optional: `CTX_SURVEY_CODE`, `CTX_SURVEY_HISTORY` — each passed as `--context` when the file exists and is non-empty.
- `CTX_CONCERNS_LOG` — auto-generated by each wrapper via `concern-ledger render-concerns-log`; do not set it from the caller (#2185).

Exit codes pass through to the caller unchanged.

The wrapper internally:
1. Builds (per-stage, marker-gated at `<CONTROL_DIR>/codex-context.<FORMAT>.built`)
   the unified context at `<CONTROL_DIR>/<FORMAT>-codex-context.md` (one file per format, so one
   format's build never overwrites another's; renamed from `-context.md` to avoid WI-9 collision) via
   `bin/build-codex-context`. Only `test-review` and `security-code` pass `--with-detail`, which adds the
   approved `detail` part (from `bin/approved-plan-paths`) after the outline part; the plan formats never carry it. Each part starts with its marker
   `<!-- codex-context-section: intent source=<PLANS_DIR>/<session-id>-intent.md -->` or
   `<!-- codex-context-section: outline source=<PLANS_DIR>/<session-id>-outline.md -->`
   (`<session-id>` = first_session_id) and the section heading `## intent` / `## outline` (#2814); `review-plan-codex` splits by
   the marker only a file whose provenance the build recorded (`bin/lib/codex-context-marker.sh`), drops it, and wraps each part in a nonce-bearing `[CONTEXT SECTION START|END …]` pair.
   - If only the intent file exists, only the intent part is written.
   - If only the outline file exists, only the outline part is written.
   - If neither exists (nor, under `--with-detail`, the detail part), the output file is deleted and no `--context <context.md>` is passed downstream.
   - The `issues` part (marker `codex-context-section: issues`, from `bin/issue-snapshot`) follows; it is reference data, never a plan step. When the snapshot fails, the part reads the unavailable marker of `skills/_shared/no-upstream-copy.md` and the build continues.
2. Pre-flights `AGENTS_MAIN_ROOT` AND `$AGENTS_MAIN_ROOT/rules/core-principles.md`
   (both mandatory — missing either → exit 4).
3. Calls `review-plan-codex` with the assembled flags, always passing
   `--context "$AGENTS_MAIN_ROOT/rules/core-principles.md"` plus the unified
   context.md (when non-empty) plus each caller-supplied `--context` whose target
   exists and is non-empty, and — whenever a repo root resolves — `--project-root
   <repo root>`, the lookup root for that project's own non-functional
   requirements. It is a separate concern from the `--repo-root` filesystem
   sandbox and is therefore forwarded even when `CODEX_MCP_FS=off`.
4. Parses status header + verdict.

The cap is checked twice: before the reviewer runs (a round past CAP exits 2 with
`FAILED — round cap reached`, no reviewer launch, no row) and after the verdict
(a non-APPROVED round at CAP ends the loop with exit 2 or 6, never 1).

## Exit code → orchestrator action (SSOT) {#exit-code--orchestrator-action-ssot}

Read the verdict from the exit code and the final `REVIEW_LOOP_VERDICT:` line, never from the reviewer body.

Quick reference (public exit codes — Contract B):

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

A concern tagged `[upstream-inconsistency …]` pauses the loop for the user's decision: [`skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`](codex-review-loop/upstream-inconsistency-pause.md). A review concern never reaches AskUserQuestion without its `metadata.source`; no hook blocks it — accepted unless PROJECT_NFR states that unattended LLM behaviour must be blocked mechanically. <!-- askuser-none -->

Full tables (Contract A, Contract B), RAW persistence rules, RAW naming, per-round log protocol, Outcomes, and Rationale: [`skills/_shared/codex-review-loop/exit-codes.md`](codex-review-loop/exit-codes.md).
