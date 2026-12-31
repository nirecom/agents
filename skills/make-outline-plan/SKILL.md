---
name: make-outline-plan
description: Stage 2 of the planning pipeline — propose one adopted high-level approach, with alternatives only when viable, then get user sign-off. Outputs <first_session_id>-outline.md.
model: sonnet
user-invocable: false
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

When a single obvious approach exists, skip this stage via `<<WORKFLOW_OUTLINE_NOT_NEEDED: {reason}>>`.
To skip detail too, emit `WORKFLOW_DETAIL_NOT_NEEDED` next.

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/make-outline-plan-driver.js" --at start --session <session-id>`.
Follow what each call prints until it hands over to the next skill.

Emit every sentinel from the orchestrator (Bash tool), never from a subagent.

Other files name its parts by these ids:

- The premises, the intent file and the outline skip (MOP-0).
  - Judge the skip per `skills/_shared/jev-two-stage-judge.md` with point=`outline-skip` stage=`outline`.
- The planner model and its draft (MOP-2).
  - Without a recorded level, follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`outline`; never judge it inline.
  - Read `rules/architecture-principles.md` before the first launch.
  - Every launch passes its text and the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
  - Do not emit `NEXT_STEP_PAUSE`.
- One review round (MOP-5) and what follows its exit code (MOP-6), per `skills/_shared/codex-review-loop.md`, format `outline-plan`.
  - Never set `CTX_CONCERNS_LOG`.
- The choice of the approach (MOP-7), then its approval (MOP-8) per `skills/_shared/confirm-plan.md`; the driver follows the `GATE_ACTION` of CPA-3.
- The detail skip (MOP-C1), judged BEFORE the step is completed.
  - Judge it per `skills/_shared/jev-two-stage-judge.md` with point=`detail-skip` stage=`outline`.

## Output Schema (OUTLINE_MD)

- Write in `PLAN_LANG` (`.env`) from the first draft, also when you write it yourself.
- Start with the H1 "Confirmed Approach" + `<session-id>`; the driver adds `## Issues` (empty placeholder allowed for Path C).
- Follow with the sections of `agents/outline-planner/output-format.md`.
- Add **Reused existing utilities / building blocks** and **Confirmed non-goals** (only those added this stage) before Accepted Tradeoffs (outline).
- Keep in `## Accepted Tradeoffs (outline)` only the tradeoffs the outline newly accepts, or the empty marker (`skills/_shared/no-upstream-copy.md`).

## Rules

- During the discussion loop, output to chat only the lines the driver asks for and one concern summary block per exit-2/exit-6 cap-reach.
- outline-planner and outline-reviewer never see implementation details — direction-level only.
- Never complete `detail` here; only `make-detail-plan` does.
- Fire no confirmation dialog except the MOP-8 `<<WORKFLOW_CONFIRM_OUTLINE>>` sentinel; `CONFIRM_OUTLINE=off` is its sole bypass.
- Use `AskUserQuestion` for choices, not content: `question` one sentence, option `description` ≤80 chars, approach bodies in the approval prose. <!-- askuser-none -->
- Never pause for the user during intermediate steps.
  Update files silently and inform in plain text.
  Exceptions:
  - AskUserQuestion with `metadata.source=make-outline-plan.intent-select` or `metadata.source=make-outline-plan.research-cap`
  - AskUserQuestion with `metadata.source=upstream-copy.accept-unfixed` (`skills/_shared/no-upstream-copy.md`)
  - AskUserQuestion with `metadata.source=codex-review-loop.upstream-inconsistency` (`skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`)
  - the dialogs an exit code of the review loop names (`skills/_shared/codex-review-loop/exit-codes.md`)
- Write the approval summary in the language of `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" CONV_LANG` (unset: English).
