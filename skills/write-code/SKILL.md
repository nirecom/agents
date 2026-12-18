---
name: write-code
description: Edit source code for the current task. Delegates editing and lint/typecheck/self-repair to a subagent.
model: sonnet
user-invocable: false
---

Edit source code for the current task.

## Procedure

WCD-0. Read the session facts once, before the pre-launch steps that consume them: `node "$AGENTS_MAIN_ROOT/bin/workflow/read-session-facts" --session "$SESSION_ID"`
   - `PLANS_DIR=` (substitute for every `<PLANS_DIR>` below) and `GATE_CONFIRM_CODE=` (the WCD-2 gate: `ON`/`OFF`/`ERROR`).
   - If the command exits non-zero, or `PLANS_DIR=NONE`, stop — do not proceed with any step that uses `<PLANS_DIR>`; report via /supervisor-report; never construct a path like `NONE/<session-id>-...`.
Read `rules/ops.md` before any destructive or system-state-changing command (including inside WCD-4 self-repair) — on-demand-only, never auto-injected; it owns the recovery-options-first decision path.
Read `rules/host-shell.md` (on-demand-only) before showing the user a command to run, or writing a `.ps1`.

WCD-1. Read `rules/core-principles.md`, `rules/coding.md` and `rules/architecture-principles.md` (the latter two are on-demand-only: not auto-injected, so this Read is the only way they arrive), and the target files identified from the plan.

WCD-2. **CONFIRM_CODE gate** — enumerate planned edits (one line per file: path + change intent).
   - Write every file you plan to edit, one path per line (repo-relative, nothing else on the line), to `<PLANS_DIR>/<session-id>-write-code-files.txt` with the Write tool.
   - Keep that list complete: it is the sole input of the S1b and S4 signals judged in WCD-3.
   - Then branch on `GATE_CONFIRM_CODE` from WCD-0 — `OFF`: proceed to WCD-3; `ON` or `ERROR`: present the planned edits via `AskUserQuestion` (`metadata.source=write-code.edit-plan-approve`) and wait for approval before continuing.

WCD-3. Always follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`write-code` (S1b and S4 come only from the WCD-2 list, so no stored evaluation is reused); use its `model=` and `SIGNALS_CSV` — never judge the level inline.
   Emit in Claude text output (NOT Bash echo): `> Model selected: **<model alias>** (signals: [comma-separated triggered signal IDs, or "none"])`
WCD-3a. Emit `echo "<<WORKFLOW_MARK_STEP_write_code_in_progress>>"` via Bash immediately before the WCD-4 subagent launch.

WCD-4. **Launch the `code-writer` subagent** (Agent tool, `subagent_type: "code-writer"`, `mode: "default"`, `model: <model alias from WCD-3>` — the model alias, never the level `high` / `low`); its definition carries the fixed directives, A-layer language essence and lint recipes. Put in the prompt:
   - Target files and planned edit summary from WCD-2.
   - The canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section, verbatim as a standalone line, with `<AGENTS_MAIN_ROOT>` replaced by the literal absolute path.
   - (Optional) Follow `skills/_shared/nfr-severity-calibration.md` to obtain the PROJECT NFR block and use it as an implementation constraint when relevant.
WCD-5. Parse the subagent summary. Surface tool output on failure. Collect all `check skipped` notes and scope-expansion notes.

WCD-5a. Run `skills/write-code/scripts/self-check-siblings.sh "<what changed>" "<why>"` — CPR-E2C sibling-sweep reminder.
WCD-5b. Run `skills/write-code/scripts/detect-contract-pins.sh <edited-files>` — flag edited files with no matching test; fold into WCD-6.

WCD-6. Present the final edited file list + skipped-check notes + scope-expansion notes to the user — gated by **CONFIRM_CODE gate (post-action review)**:
   Gate check: apply skills/_shared/confirm-plan.md CPA-3 — run next-step --gate and follow GATE_ACTION.
   - `GATE_ACTION=proceed`: skip WCD-6; proceed (no user wait).
   - `GATE_ACTION=ask`: present the file list and notes; record each per `skills/_shared/handoff-record.md` (`--step write_code`; `--class E --key write-code:checks-skipped` / `--class D --key write-code:scope-expansion`).

## Rules

- Mode-orthogonal: behavior is identical regardless of worktree mode. Do not show diffs in the conversation.
- Never edit test files — `/write-tests` owns them.
- Follow `skills/_shared/combined-glossary.md` (writer directives).
- Subagent self-repair cap: 3 iterations.

## Completion

Emit `echo "<<WORKFLOW_MARK_STEP_write_code_complete>>"` via Bash after WCD-6; skip it when the subagent failed or the WCD-6 review was rejected — fix the work and re-run WCD-4 first.
Then run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "$SESSION_ID"` and follow its ACTION — it routes to /review-tests when write_code changed the review scope.
When /review-tests is reopened and the user decides to stop, emit WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED (procedure: skills/review-tests/SKILL.md).
Never emit WORKFLOW_REVIEW_TESTS_COMPLETE manually.
