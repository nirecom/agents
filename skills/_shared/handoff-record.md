# Handoff Record Catalog

The calling skill's step owns when to write.
`docs/architecture/claude-code/state-handoff-record.md` owns the record fields.

- Write every entry with `node "$AGENTS_MAIN_ROOT/bin/workflow/handoff-append"`, passing `--class` / `--step` / `--key` / `--summary` / `--pointer` / `--origin procedure-point`.
- When a stderr line says the record was not written, continue the procedure unchanged.
- Use `--pointer -` when no canonical artifact owns the detail.
- Keep `--summary` to one line.

## Scope

Only classes D and E have per-step schemas.
Never write a step-specific format for classes A–C, F and G.

## Cross-session entries (`--step -`)

| class | key | Trigger | summary | pointer |
|---|---|---|---|---|
| D | `env-guard-workaround` | `WORKFLOW_OFF` / `WORKTREE_OFF` used, or a workaround passed a guard that blocked a sanctioned command | which guard blocked what, and the form that got through | `-` |
| E | `supervisor-reported` | written by `bin/supervisor-report` itself | category + severity + topic | `<CONTROL_DIR>/supervisor-state.json` |

## Per-step entries

| step | class | key | Trigger | summary | pointer |
|---|---|---|---|---|---|
| `review_tests` | E | `review-tests:sentinel` | RT-5b / RT-5c returned a sentinel line | which sentinel + `token=` value + warnings count | `<CONTROL_DIR>/test-review-unresolved-concerns.json` |
| `review_tests` | D | `review-tests:codex-exit` | written by `run-codex-review-loop.sh` itself (exit 4 / 7 / 8) | exit code + route taken | `<PLANS_DIR>/<sid>-test-review-codex-round-<N>-raw.md` |
| `write_tests` | E | `write-tests:not-needed` | `WORKFLOW_WRITE_TESTS_NOT_NEEDED` was emitted | why tests are not needed | `-` |
| `write_tests` | D | `write-tests:model-fallback` | WT-6 took the `NONE` fallback | how the level was derived without a persisted evaluation | `<CONTROL_DIR>/write-tests-signals.txt` |
| `write_code` | E | `write-code:checks-skipped` | the writer reported a `check skipped` note | which check was skipped and why | `-` |
| `write_code` | D | `write-code:scope-expansion` | the writer reported a scope-expansion note | the approved scope expansion | `<PLANS_DIR>/<sid>-detail.md` |
| `run_tests` | D | `run-tests:flaky` | Re-running changed a test's result | target test + how it was stabilized | `-` |
| `push_branch` (or `merge_to_main`) | D | `commit-push:blocked` | a blocked outcome (below) | outcome name + the workaround that worked | `-` |
| `push_branch` (or `merge_to_main`) | E | `commit-push:pushed` | an outcome `commit-push-dispatch.md` records as landed | pushed branch | state `last_pushed_sha` |

`commit-push-dispatch.md` outcome is `gate_blocked`/`branch_mismatch`/`staging_incomplete`/`staging_check_failed`/`commit_timeout`/`push_failed`/`conflict`/`this_pr_open`/`bootstrap_pending`: blocked.
