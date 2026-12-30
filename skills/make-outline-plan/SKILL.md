---
name: make-outline-plan
description: Stage 2 of the planning pipeline — propose one adopted high-level approach, with alternatives only when viable, then get user sign-off. Outputs <first_session_id>-outline.md.
model: sonnet
user-invocable: false
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

When a single obvious approach exists, skip this stage via `<<WORKFLOW_OUTLINE_NOT_NEEDED: {reason}>>`.
To skip detail too, emit `WORKFLOW_DETAIL_NOT_NEEDED` next.

## Inputs

- `<INTENT_MD>` — output of `clarify-intent`, possibly carried in from another session.
- `<PLANS_DIR>/<session-id>-survey-{code,history}.md` — optional; contain `## Verified Claims`.

## Procedure

Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`.
Run `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent` and `... --step outline` once each.
Substitute the outputs for `<INTENT_MD>` / `$INTENT_MD` and `<OUTLINE_MD>` / `$OUTLINE_MD`.
When the outline call fails, write no outline: halt and surface its stderr.
Emit every sentinel from the orchestrator (Bash tool), never from a subagent.

MOP-0. Before resolving the intent file, run the command below and follow its ACTION and NEXT_HINT.
   - `node "$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/mop-entry-driver.js" --session "$CLAUDE_CODE_SESSION_ID"`
MOP-1. Take the files from its `INTENT_MD` / `OUTLINE_MD` lines.
   - On `ACTION=ask_user`, give the `AskUserQuestion` `metadata.source=make-outline-plan.intent-select`.
   d. Judge the outline skip: follow `skills/_shared/jev-two-stage-judge.md` with point=`outline-skip` stage=`outline`.
      On `SKIP=true` go to Completion.
MOP-2. **Select the planner model, then delegate.**
   - Run `bash -c 'node "$AGENTS_MAIN_ROOT/bin/workflow/read-complexity-evaluation" --session "$SESSION_ID" --stage outline'`.
   - If line 1 is not `NONE`, use its `model=<alias>` and `signals=<csv-or-none>` lines.
   - If `NONE`, follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`outline` and use its `model=` and `SIGNALS_CSV`; never judge the level inline.
   - Emit as Claude text: `Model selected: **<model= alias>** (signals: [ids from the signals line, or "none"])`.
   - Delegate to **outline-planner** (Agent tool, `subagent_type: outline-planner`, `model: <model= from MOP-2>`) with the full `<INTENT_MD>` and task context.
   - Read `rules/architecture-principles.md`.
   - Pass its contents to every outline-planner launch as design constraints.
   - Pass the same `model:` in every later outline-planner launch.
   - Put the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section into every outline-planner prompt.
   - Do not emit `NEXT_STEP_PAUSE`.
MOP-3. If outline-planner returns `SINGLE_APPROACH_JUSTIFIED: <reason>`:
   - Tell the user only one approach is viable, citing the reason.
   - Write to `<OUTLINE_MD>` the H1 and an itemized `## Adopted approach` covering every `triage: MUST` member of intent.md `## Class members`.
   - Take Reason for adoption from the reason, and Cross-component risks from `CROSS_COMPONENT_RISKS:`.
   - Write `## Delivery plan` from `DELIVERY_PLAN:` (absent: "(not provided — planner pre-dates this convention)").
   - Write `## Accepted Tradeoffs (outline)` from `ACCEPTED_TRADEOFFS:` (absent: the empty marker).
   - Never write `## Issues` or `## Class members`.
   - Continue with MOP-4a, MOP-5, MOP-7 and MOP-8.
MOP-4. If outline-planner returns `NEEDS_RESEARCH`, run `/deep-research` and re-prompt outline-planner with the findings, at most 2 rounds.
MOP-4a. After each outline-planner draft, carry `## Issues` verbatim from intent.md by the command below.
   - `bash "$AGENTS_MAIN_ROOT/skills/_shared/assemble-mandatory.sh" --source-kind intent "$INTENT_MD" "$OUTLINE_MD" "$OUTLINE_MD"`
   - On a non-zero exit, re-prompt outline-planner once and re-assemble.
     - On a second failure, halt the loop.
   - Never instruct the planner to author `## Issues` or `## Class members`.
   - Keep in `## Accepted Tradeoffs (outline)` only the tradeoffs the outline newly accepts, or the empty marker (`skills/_shared/no-upstream-copy.md`).
   - Before every MOP-5 round, run `node "$AGENTS_MAIN_ROOT/bin/check-upstream-copy" --plan "$OUTLINE_MD" --upstream "$INTENT_MD"`.
   - On its exit 1, re-delegate its stderr to the planner without a review round.
MOP-5. **Codex review loop.** Follow `skills/_shared/codex-review-loop.md` with FORMAT=outline-plan.
   - Each round, run `"$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/run-codex-review-loop.sh"` with `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR` exported.
   - Export `CTX_SURVEY_CODE` / `CTX_SURVEY_HISTORY` when available.
   - Never set `CTX_CONCERNS_LOG`.
MOP-6. **Exit dispatch.** After each wrapper run, run the command below and follow its ACTION and NEXT_HINT.
   - `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format outline-plan --stage make-outline-plan --exit <rc> --control-dir <CONTROL_DIR>`
   - Get `<CONTROL_DIR>` by `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
MOP-7. On `APPROVED`:
   - Read `<CONV_LANG>` by the standalone call `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" CONV_LANG` (unset: English).
   - Record the approach with the best trade-off (cost, risk, existing-code consistency, delivery timeline) as `CHOSEN_APPROACH=<approach-name>`.
   - Emit as the turn-final message in `CONV_LANG`, not in outline.md, one paragraph per approach: rationale, trade-offs, delivery plan.
   - End it with `Recommended approach: <name> — <one-line reason>` above the CPA-3 lines.
   - Include the lists of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md` `## Approval screen`.
     - On a re-run after its B, revise the outline as a diff.
   - List every `[glossary-drift ` concern closed without a text change, with its reason (`skills/_shared/glossary-drift-check.md` `## Approval list`).
MOP-8. Write the chosen approach to `<OUTLINE_MD>` per the Output Schema, then run `skills/_shared/confirm-plan.md` CPA-1 and CPA-2 even when confirmation is off.
   - When `CHOSEN_APPROACH` differs from the Adopted approach, rewrite in the orchestrator; never re-prompt the planner:
     - Itemize it as the new Adopted approach and move the former one to Considered alternatives.
     - Rewrite `## Accepted Tradeoffs (outline)`, then rerun MOP-4a and pass its check.
   Gate check: apply skills/_shared/confirm-plan.md CPA-3 — run next-step --gate and follow GATE_ACTION.
   - **`GATE_ACTION=audit-wait` / `audit-block`:** follow CPA-3.
   - **`GATE_ACTION=proceed`:** emit a one-paragraph prose summary and proceed without `<<WORKFLOW_CONFIRM_OUTLINE>>`.
   - **`GATE_ACTION=ask`:** follow the three CPA-3 steps with `echo "<<WORKFLOW_CONFIRM_OUTLINE: {one-line summary}>>"` alone in its message.
     - After Allow, co-emit the `make-detail-plan` Skill invocation.
     - On Revise, ask what to change, re-run outline-planner, and loop back to MOP-7.

## Output Schema (`<OUTLINE_MD>`)

- Write in `PLAN_LANG` (`.env`) from the first draft, MOP-3 included.
- Start with the H1 "Confirmed Approach" + `<session-id>`, then `## Issues` from MOP-4a (empty placeholder allowed for Path C).
- Follow with the sections of `agents/outline-planner/output-format.md`.
- Add **Reused existing utilities / building blocks** and **Confirmed non-goals** (only those added this stage) before Accepted Tradeoffs (outline).

## Rules

- During the discussion loop, output to chat only a status line per round, the CPA-2 plan-link line, the MOP-7 summary, and one concern summary block per exit-2/exit-6 cap-reach.
- Write the status line as `Round N: APPROVED` or `Round N: NEEDS_REVISION (proceeding)`.
- Write diagnostics to `<session-id>-outline-debug.log`.
- outline-planner and outline-reviewer never see implementation details — direction-level only.
- Never complete `detail` here; only `make-detail-plan` does.
- Fire no confirmation dialog except the MOP-8 `<<WORKFLOW_CONFIRM_OUTLINE>>` sentinel; `CONFIRM_OUTLINE=off` is its sole bypass.
- Use `AskUserQuestion` for choices, not content: `question` one sentence, option `description` ≤80 chars, approach bodies in the MOP-7 prose. <!-- askuser-none -->
- Never pause for the user during intermediate steps.
  Update files silently and inform in plain text.
  Exceptions, each by AskUserQuestion: <!-- askuser-none -->
  - `metadata.source=upstream-copy.accept-unfixed` (`skills/_shared/no-upstream-copy.md`)
  - `metadata.source=codex-review-loop.upstream-inconsistency` — an `[upstream-inconsistency ` concern (`skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`)

## Completion

MOP-C1. Judge the detail skip BEFORE completing outline: follow `skills/_shared/jev-two-stage-judge.md` with point=`detail-skip` stage=`outline`.
   Then, as a separate Bash call, run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step outline --complete --next` and follow its output.
