---
name: write-tests
description: Plan and write test cases with high reasoning effort. Test iteration runs in a subagent to minimize confirmations.
model: sonnet
user-invocable: false
---

## Procedure

In the linked worktree, run `node "$AGENTS_MAIN_ROOT/skills/write-tests/scripts/write-tests-driver.js" --at start --session <session-id>`.
Follow what each call prints until it hands over to the next step.

WT-1. Read:
   - `rules/core-principles.md`
   - `skills/_shared/test-design.md`
   - `rules/test.md` — on-demand-only, so this Read is mandatory
   - `skills/_shared/test-design/parser-regex-tests.md` for a parser, regex or allowlist target; apply its Table-Driven Tests pattern.

WT-2. Identify which source files need tests.

WT-3. **Enumerate call paths**: for each source file, trace its callers, its callees, and the format each boundary expects.
   - List each boundary's failure modes (wrong format, missing field, wrong type, unexpected value) as error cases.

WT-4. List the planned test cases that meet the test demand of `test-design.md`, the WT-3 error cases included.

WT-5. The destination of each case group, per `skills/_shared/test-design/append-vs-new.md`; never decide it by eye.
   - The driver asks by AskUserQuestion with `metadata.source=write-tests.unsupported-language` and `metadata.source=write-tests.case-plan-approve`.

WT-6. The model; without a recorded level, follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`write-tests`.

WT-7. **Launch the `test-writer` subagent** (Agent tool, `subagent_type: "test-writer"`, `mode: "default"`, `model:` as the driver prints it). Put in the prompt:
   - `task_complexity_signals`: the printed signals, or "none"
   - `source_files`: the paths from WT-2
   - `target_symbols`: the names of the functions under test; never line numbers
   - `reference_files`: the files to read but not edit, without line numbers
   - `planned_cases`: the cases from WT-4, each with the source set it protects
   - `test_destinations`: one entry per case group, keyed by its complete source set: `append <path>` or `new`, with the languages of the row
   - The canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section, verbatim as a standalone line.
   - The PROJECT NFR block of `skills/_shared/nfr-severity-calibration.md`, when it constrains the tests.

Never read the test files while the subagent writes them (SC-W, `skills/_shared/subagent-concurrency.md`).

WT-8. The user's review of the written tests, per `skills/_shared/confirm-plan.md`; the driver follows the `GATE_ACTION` of CPA-3.

## Completion

- The driver asks by AskUserQuestion with `metadata.source=write-tests.gate-high` when the `/review-tests` gate holds a HIGH row; the user fixes the test or accepts the gap.
- When the early pre-commit check stops the completion or `/review-tests`, follow the per-owner guidance of its notice.
- A change that needs no test ends with `<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: {reason}>>`, printed by `--at not-needed`.
- Run the tests for validation only: only `tests/run-all.sh` or the `test-runner` worker is run_tests evidence.

## Rules

- Never test the prose of a prompt file or doc; see `rules/test.md` "Static Content of Prompts and Docs".
- Follow `skills/_shared/combined-glossary.md` (writer directives).
