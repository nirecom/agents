---
name: write-code
description: Edit source code for the current task. Delegates editing and lint/typecheck/self-repair to a subagent.
model: sonnet
user-invocable: false
---

## Procedure

Read `rules/ops.md` before any destructive or system-state-changing command.
Read `rules/host-shell.md` before showing the user a command to run, or writing a `.ps1`.

Run `node "$AGENTS_MAIN_ROOT/skills/write-code/scripts/write-code-driver.js" --at start --session <session-id>`.
Follow what each call prints until it hands over to the next step.
Before planning the edits, Read `rules/core-principles.md`, `rules/coding.md`, `rules/architecture-principles.md`, and the plan's target files.
After the edits, surface every `check skipped` and scope-expansion note of the subagent.
The post-action CONFIRM_CODE gate follows `skills/_shared/confirm-plan.md` CPA-3.

Other files name its parts by these ids:

WCD-2. **CONFIRM_CODE gate**: the planned edits, by `AskUserQuestion` (`metadata.source=write-code.edit-plan-approve`) unless the gate is OFF.

WCD-3. Follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`write-code`; never judge the level inline.

WCD-4. Launch the `code-writer` subagent (Agent tool, `subagent_type: "code-writer"`, `mode: "default"`, `model: <the alias of WCD-3>`).
   - Put in its prompt `target_symbols`: the names of the functions to change; never line numbers.
   - Put in its prompt `reference_files`: the files to read but not edit, without line numbers.
   - Put in its prompt the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
   - Optionally add the PROJECT NFR block from `skills/_shared/nfr-severity-calibration.md`.

## Rules

- Behave identically in every worktree mode.
- Do not show diffs in the conversation.
- Never edit test files — `/write-tests` owns them.
- Follow `skills/_shared/combined-glossary.md` (writer directives).

## Completion

When the early pre-commit check stops the completion, follow the per-owner guidance of its notice.
When /review-tests is reopened and the user decides to stop, emit WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED per `skills/review-tests/SKILL.md`.
Never emit WORKFLOW_REVIEW_TESTS_COMPLETE manually.
