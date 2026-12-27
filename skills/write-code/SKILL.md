---
name: write-code
description: Edit source code for the current task. Delegates editing and lint/typecheck/self-repair to a subagent.
model: sonnet
user-invocable: false
---

## Procedure

Read `rules/ops.md` before any destructive or system-state-changing command.
Read `rules/host-shell.md` before showing the user a command to run, or writing a `.ps1`.

WCD-0. Run once `node "$AGENTS_MAIN_ROOT/bin/workflow/read-session-facts" --session "$SESSION_ID"`.
   - Substitute `PLANS_DIR=` for every `<PLANS_DIR>` below.
   - Keep `GATE_CONFIRM_CODE=` for WCD-2.
   - `REENTRY_REMAINING_write_code=1`: first sweep the code for every defect of the re-run's kind.
   - Non-zero exit or `PLANS_DIR=NONE`: stop and report via /supervisor-report; never build a path from `NONE`.

WCD-1. Read `rules/core-principles.md`, `rules/coding.md`, `rules/architecture-principles.md`, and the plan's target files.

WCD-2. **CONFIRM_CODE gate** — list the planned edits, one line per file: path + change intent.
   - Write every file you plan to edit to `<PLANS_DIR>/<session-id>-write-code-files.txt` with the Write tool.
   - Format: one repo-relative path per line, nothing else.
   - Keep that list complete: it is the sole input of signals S1b and S4 in WCD-3.
   - `GATE_CONFIRM_CODE=OFF`: go to WCD-3.
   - `ON` or `ERROR`: present the edits via `AskUserQuestion` (`metadata.source=write-code.edit-plan-approve`) and wait for approval.

WCD-3. Follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`write-code`, even when an evaluation is stored.
   Use its `model=` and `SIGNALS_CSV`; never judge the level inline.
   Emit as text, not Bash echo: `> Model selected: **<model alias>** (signals: [comma-separated triggered signal IDs, or "none"])`
WCD-3a. Emit `echo "<<WORKFLOW_MARK_STEP_write_code_in_progress>>"` via Bash immediately before WCD-4.

WCD-4. Launch the subagent: Agent tool, `subagent_type: "code-writer"`, `mode: "default"`, `model: <model alias from WCD-3>` (never the level `high` / `low`).
   Put in the prompt:
   - The target files and planned edits from WCD-2.
   - The canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
   - (Optional) The PROJECT NFR block from `skills/_shared/nfr-severity-calibration.md`, as an implementation constraint.

WCD-5. Surface the tool output on failure.
   Collect all `check skipped` and scope-expansion notes.
WCD-5a. Run `skills/write-code/scripts/self-check-siblings.sh "<what changed>" "<why>"`.
WCD-5b. Run `skills/write-code/scripts/detect-contract-pins.sh <edited-files>`.
   Fold flagged files into WCD-6.

WCD-6. **CONFIRM_CODE gate (post-action review)** — follow `skills/_shared/confirm-plan.md` CPA-3.
   - `GATE_ACTION=proceed`: go to Completion without waiting for the user.
   - `GATE_ACTION=ask`: present the final edited file list and the WCD-5 notes.
     Record each note per `skills/_shared/handoff-record.md` with `--step write_code`.
     Skipped checks: `--class E --key write-code:checks-skipped`.
     Scope expansion: `--class D --key write-code:scope-expansion`.

## Rules

- Behave identically in every worktree mode.
- Do not show diffs in the conversation.
- Never edit test files — `/write-tests` owns them.
- Follow `skills/_shared/combined-glossary.md` (writer directives).

## Completion

When the subagent failed or the WCD-6 review was rejected, fix the work and re-run WCD-4 first.
After WCD-6, emit `echo "<<WORKFLOW_MARK_STEP_write_code_complete>>"` via Bash.
Then run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "$SESSION_ID"` and follow its ACTION.
When /review-tests is reopened and the user decides to stop, emit WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED per `skills/review-tests/SKILL.md`.
Never emit WORKFLOW_REVIEW_TESTS_COMPLETE manually.
