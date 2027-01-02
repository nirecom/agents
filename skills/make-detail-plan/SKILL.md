---
name: make-detail-plan
description: Stage 3 of the planning pipeline. Produce a file-level plan from the confirmed intent and outline, have it reviewed, then get user approval.
model: sonnet
user-invocable: false
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/make-detail-plan/scripts/make-detail-plan-driver.js" --at start --session <session-id>`.
Follow what each call prints until it hands over to the next skill.

Other files name its parts by these ids:

- MDP-3: the planner model and its draft. Read each printed plan file before planning; never plan from assumptions.
  - Without a recorded level, follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`detail`.
  - Every launch passes `rules/architecture-principles.md` and the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
- MDP-5: one review round per `skills/_shared/codex-review-loop.md`, format `detail-plan`.
  - Never fall back to `detail-reviewer` on exit 4.
- MDP-7: assembly and approval per `skills/_shared/confirm-plan.md`; the driver follows the `GATE_ACTION` of CPA-3.

## Research Escalation

A planner reply that starts with `NEEDS_RESEARCH` (format: `agents/detail-planner/procedure.md`) goes to the driver like any draft; judge nothing yourself.
Never complete the detail step while a research question is open.

## Skipping

Run `bash "$AGENTS_MAIN_ROOT/skills/make-detail-plan/scripts/skip-conditions.sh"` for when to write the plan without the planner, or to skip the stage without a recorded judgment.

## Rules

- **One user-facing confirmation per run**: the plan approval in MDP-7. Between review rounds, write drafts silently and pause only for a dialog the driver prints.
- The dialogs that may interrupt a round:
  - AskUserQuestion with `metadata.source=make-detail-plan.research-cap` or `metadata.source=make-detail-plan.malformed-cap`.
  - AskUserQuestion with `metadata.source=make-detail-plan.draft-unfit`.
  - AskUserQuestion with `metadata.source=upstream-copy.accept-unfixed`, per `skills/_shared/no-upstream-copy.md`.
  - The upstream dialogs of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`.
- During the loop, chat holds only:
  - one status line per round (`Round N: APPROVED|NEEDS_REVISION (proceeding)`);
  - the Delivery plan and `Model selected` lines;
  - one concern summary when a round reaches its cap.
- Give an analysis summary as turn-final text or in the dialog preview, never between tool calls: VS Code does not show it there.
- Planner and reviewer apply `skills/_shared/priority-hierarchy.md`: a concern never overrides a decision of the approved intent or outline.
- Write the detail plan in PLAN_LANG from the first draft; never translate an English draft.
- Write the approval summary in the language of `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" CONV_LANG`, when it prints one.
- Accepting residual concerns never skips a security-plan review that has not run.

## Completion

Complete the step only after the approval of an earlier response; never put both in one Bash call.
Read `rules/branch.md` and `rules/worktree.md` before recording the branching, and never record it while the plan is unapproved.
