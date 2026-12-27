# Codex Review Loop — Shared Protocol

`bin/run-codex-review-loop` derives the round from the review record; never track it in the caller.
Every codex loop is capped at 2 rounds, with no extension round.
Use `--force-round <N>` only to recover a corrupt counter by hand, or in a test harness.

## Parameters (caller supplies)

`bin/resolve-accepted-tradeoffs-file` builds the merged file.
RAW_FILE names: exit-codes.md d.1.

| Parameter | outline value | detail value |
|---|---|---|
| FORMAT | `outline-plan` | `detail-plan` |
| CONCERNS_LOG | `<PLANS_DIR>/<session-id>-outline-concerns-log.md` | `<PLANS_DIR>/<session-id>-concerns-log.md` |
| DEBUG_LOG | `<PLANS_DIR>/<session-id>-outline-debug.log` | `<PLANS_DIR>/<session-id>-detail-debug.log` |
| CAP | 2 | 2 |
| PLANNER_AGENT | `outline-planner` | `detail-planner` |
| PLANNER_MODEL | `model=` from MOP-2 | `model=` from MDP-3 |
| REVIEWER_AGENT | `outline-reviewer` | `detail-reviewer` |
| ACCEPTED_TRADEOFFS_FILE | merged file of `intent` | merged file of `outline` → `intent` |
| NON_APPROVED_VERDICT | `MISSING_ALTERNATIVE:` or `NEEDS_REVISION` | `NEEDS_REVISION` |

## Parameters (review-only formats)

These formats and `security-code` have no PLANNER_AGENT.

| Parameter | security-plan | test-review | pm-review |
|---|---|---|---|
| FORMAT | `security-plan` | `test-review` | `pm-review` |
| CONCERNS_LOG | `<PLANS_DIR>/<session-id>-security-plan-concerns-log.md` | `<PLANS_DIR>/<session-id>-test-review-concerns-log.md` | (none) |
| DEBUG_LOG | `<PLANS_DIR>/<session-id>-security-plan-debug.log` | `<PLANS_DIR>/<session-id>-test-review-debug.log` | (none) |
| CAP | 2 | 2 | 2 |
| REVIEWER_AGENT | `plan-security-reviewer` | `test-reviewer` | the assigned PM session (pm-pre-pr-contact.md `## Review request`) |
| ACCEPTED_TRADEOFFS_FILE | merged file of `outline` → `intent` | merged file of `detail` → `outline` → `intent` | (none) |
| NON_APPROVED_VERDICT | `NEEDS_REVISION` | `NEEDS_REVISION` | `NOT_OK` |

`pm-review` is not a codex loop: `bin/review-rounds` records each request.
- CAP is 2 non-OK rounds, no extension.
- A round ended by the PM's OK does not count.

## Fallback on exit 3

Exit 3 = codex CLI unusable → run the CC REVIEWER_AGENT fallback, one counted round of the loop, as four standalone steps with the same exports:

1. Run the stage wrapper with `--fallback-brief`.
   Build the REVIEWER_AGENT prompt from:
   - its stdout, verbatim;
   - the `bin/resolve-accepted-tradeoffs-file` path of the format's chain, as the Accepted Tradeoffs file;
   - the file of a `FALLBACK_INPUT=<path>` line, to review in place of the full draft (`security-code`: the `context` of `security-scanner`).
2. Silently launch REVIEWER_AGENT.
3. Write its output with the Write tool to `<PLANS_DIR>/<session-id>-{outline,detail,security-plan,test-review}-fallback-raw.md`.
4. Run the stage wrapper with `--prestaged-report <that file> --prestaged-producer <REVIEWER_AGENT> --prestaged-exec PERFORMED`.
   - Handle its exit code by the table below (`INPUT_ERROR <path>` → exit 4).

- `review-tests`: make both stage wrapper calls through `scripts/run-fallback-review.sh`.
- `security-code`: follow the steps of the NEXT_HINT, with `security-scanner`.

In every REVIEWER_AGENT and `security-scanner` launch:

- Pass `model:` = the `model=` line of `node "$AGENTS_MAIN_ROOT/bin/resolve-role-model" --role reviewer`.
- Carry the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section (`security-scanner` JSON: key `dispatch_directive`).
- Tell it to write, as the last line after `<!-- end-codex-output -->`, `BOUNDARY_VERSION: <the Version: value of the fetched block's ## Threat boundary section>`.
- For the `security-scanner` JSON, set the `boundary_version_echo` key instead of that echo line.

## Ledger format

Pass FORMAT as the `--format` of `bin/concern-ledger`.
For `security-code`, pass `review-security-shared`.
Ledger schema and lifecycle: `skills/_shared/concern-ledger.md`.

## Per-round protocol

- While a round is in flight, read only the frozen upstream plan artifacts (intent / outline), never the round's own output files (SC-W — `skills/_shared/subagent-concurrency.md`).
- Have the planner write its output to `<PLANS_DIR>/<session-id>-{outline,detail}.md` with the Write tool.
- Run the caller skill's `skills/<skill>/scripts/run-codex-review-loop.sh` in one Bash call, with `AGENTS_MAIN_ROOT`, `SESSION_ID` and `PLANS_DIR` exported.
- Export `CTX_SURVEY_CODE` / `CTX_SURVEY_HISTORY` when you have those files.
- Never set `CTX_CONCERNS_LOG`.
- Only `test-review` and `security-code` add the approved detail plan and pass every plan but the intent by name (`docs/architecture/claude-code/review-groups.md`).

## Exit code → orchestrator action (SSOT) {#exit-code--orchestrator-action-ssot}

Read the verdict from the exit code and the final `REVIEW_LOOP_VERDICT:` line, never from the reviewer body.
After each wrapper run, run this and follow its ACTION and NEXT_HINT:
`node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format <FORMAT> --stage <stage> --exit <rc> --control-dir <CONTROL_DIR>`
`<CONTROL_DIR>` = the output of `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
Regenerate the table below with `node "$AGENTS_MAIN_ROOT/bin/print-codex-review-loop-actions" --markdown-table`; never edit its rows.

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
| 11 | BASELINE_FAILED | HALT; no fallback. Unreadable review version → re-run `/workflow-init`; failed write or moved ref → remove the cause, re-run; no sent record → follow stderr. |
| 12 | OVER_LIMIT | Nothing sent, no round used. Narrow the input and re-run, or accept it as Dropped (`docs/architecture/claude-code/accept-sentinel-gate.md`). |

On a concern tagged `[upstream-inconsistency …]`, pause the loop per [upstream-inconsistency-pause.md](codex-review-loop/upstream-inconsistency-pause.md).
Never put a review concern into AskUserQuestion without its `metadata.source`. <!-- askuser-none -->
What to do on exits 1, 3, 4 and 7 beyond the NEXT_HINT, RAW_FILE names, and the round log: [`exit-codes.md`](codex-review-loop/exit-codes.md).
