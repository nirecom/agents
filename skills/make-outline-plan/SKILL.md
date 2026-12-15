---
name: make-outline-plan
description: Propose one adopted high-level approach, plus mutually-exclusive alternatives only when viable, via outline-planner + outline-reviewer, then get user sign-off. Stage 2 of the three-stage planning pipeline. Outputs <first_session_id>-outline.md.
model: sonnet
user-invocable: false
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

Skip this stage via `<<WORKFLOW_OUTLINE_NOT_NEEDED: {reason}>>` when a single obvious approach exists; to skip detail too, emit `WORKFLOW_DETAIL_NOT_NEEDED` next.

## Inputs

- `<INTENT_MD>` — output of `clarify-intent` (cross-session carry-in allowed); it and `<OUTLINE_MD>` carry first_session_id.
- `<PLANS_DIR>/<session-id>-survey-{code,history}.md` — optional; contain `## Verified Claims`
- The orchestrator emits every sentinel (Bash tool), never a subagent.

## Procedure

Apply `skills/_shared/resolve-plans-dir.md` once for every `<PLANS_DIR>`.
Run `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent` and `... --step outline` once each; substitute the outputs for every `<INTENT_MD>` / `$INTENT_MD` and `<OUTLINE_MD>` / `$OUTLINE_MD`; when the outline call fails, write no outline: halt and surface its stderr.

MOP-0. **Premise gate and Research completion.** Run `node "$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/mop-entry-driver.js" --session "$CLAUDE_CODE_SESSION_ID"` before resolving the intent file; follow its ACTION and NEXT_HINT.

MOP-1. Its `INTENT_MD` / `OUTLINE_MD` lines name the files; `ACTION=ask_user` → `AskUserQuestion` (`metadata.source=make-outline-plan.intent-select`), then rerun with `--intent <chosen file name>`.
   d. Judge the outline skip: follow `skills/_shared/jev-two-stage-judge.md` with point=`outline-skip` stage=`outline`; on `SKIP=true` skip to Completion.

MOP-2. **Select the planner model, then delegate.** Run `bash -c 'node "$AGENTS_MAIN_ROOT/bin/workflow/read-complexity-evaluation" --session "$SESSION_ID" --stage outline'`. If line 1 is not `NONE`, use its `model=<alias>` and `signals=<csv-or-none>` lines directly.
   If `NONE`: follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`outline`; use its `model=` and `SIGNALS_CSV` — never judge the level inline.
   Emit (Claude text, not Bash): `Model selected: **<model= alias>** (signals: [ids from the `signals=` line, or "none"])`.
   Delegate to **outline-planner** (Agent tool, `subagent_type: outline-planner`, `model: <model= from MOP-2>`) with the full `<INTENT_MD>` and task context.
   Read `rules/architecture-principles.md` (on-demand-only, never auto-injected) and pass its contents to every outline-planner launch as design constraints.
   Every outline-planner prompt carries the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section; every later launch (MOP-3, MOP-4, MOP-4a, MOP-5, MOP-8) passes the MOP-2 `model:`.
   Do not emit `NEXT_STEP_PAUSE`.

MOP-3. If outline-planner returns `SINGLE_APPROACH_JUSTIFIED: <reason>` (optionally `DELIVERY_PLAN: <plan>` on the next line):
   - Tell the user only one approach is viable (citing the reason); the outline is still reviewed.
   - Write to `<OUTLINE_MD>` the H1, an itemized `## Adopted approach` covering every `triage: MUST` member of intent.md `## Class members` (Reason for adoption from the reason, Cross-component risks from `CROSS_COMPONENT_RISKS:`), `## Delivery plan` from `DELIVERY_PLAN:` (absent: "(not provided — planner pre-dates this convention)"), and `## Accepted Tradeoffs (outline)` from `ACCEPTED_TRADEOFFS:` (absent: the empty marker). Do NOT write `## Issues` or `## Class members`.
   - Run `bash "$AGENTS_MAIN_ROOT/skills/_shared/assemble-mandatory.sh" --source-kind intent "$INTENT_MD" "$OUTLINE_MD" "$OUTLINE_MD"`, then the MOP-5 review loop and MOP-7 / MOP-8 (MOP-7 has no alternative to compare).

MOP-4. If outline-planner returns `NEEDS_RESEARCH`: run `/deep-research`, then re-prompt outline-planner with findings. Research budget: 2 rounds.

MOP-4a. **Mandatory sections carry-forward.** After each outline-planner draft, carry `## Issues` verbatim from intent.md: run `bash "$AGENTS_MAIN_ROOT/skills/_shared/assemble-mandatory.sh" --source-kind intent "$INTENT_MD" "$OUTLINE_MD" "$OUTLINE_MD"` (Bash tool).
   - Do NOT instruct the planner to author `## Issues` or `## Class members` (its SSOT is intent.md); the helper strips planner-authored copies.
   - Helper exit non-zero → re-prompt outline-planner once and re-assemble; second failure → halt the loop.
   - outline-planner writes only the tradeoffs the outline newly accepts in `## Accepted Tradeoffs (outline)` (the empty marker when none); intent's stay in intent.md (`skills/_shared/no-upstream-copy.md`).
   - Before every MOP-5 round, run `node "$AGENTS_MAIN_ROOT/bin/check-upstream-copy" --plan "$OUTLINE_MD" --upstream "$INTENT_MD"` — exit 1 re-delegates its stderr to the planner without a review round.

MOP-5. **Codex review loop** per `skills/_shared/codex-review-loop.md`: FORMAT=outline-plan, CAP=2, PLANNER_AGENT=outline-planner, REVIEWER_AGENT=outline-reviewer, ACCEPTED_TRADEOFFS_FILE=the merged file `bin/resolve-accepted-tradeoffs-file` builds from the `intent` chain, NON_APPROVED_VERDICT=MISSING_ALTERNATIVE (a missing viable alternative) or NEEDS_REVISION (every other non-approval).
   Each round, run `"$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/run-codex-review-loop.sh"` with `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR` exported, plus optional `CTX_SURVEY_CODE` / `CTX_SURVEY_HISTORY` (`--context` when non-empty); never set `CTX_CONCERNS_LOG`.

MOP-6. **Exit dispatch.** After each wrapper run, run `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format outline-plan --stage make-outline-plan --exit <rc> --control-dir <CONTROL_DIR>` (`<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`) and follow its ACTION and NEXT_HINT; exit 2's summary reads `<CONTROL_DIR>/outline-plan-concern-ledger-cap-snapshot.txt`. **Exit 4 must NOT trigger `outline-reviewer` fallback.**

MOP-7. On `APPROVED`:
   Read `<CONV_LANG>` from the standalone call `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" CONV_LANG`.
   Record the approach with the best trade-off (cost, risk, existing-code consistency, delivery timeline) as `CHOSEN_APPROACH=<approach-name>`.
   Emit the rationale as the turn-final assistant message, in `CONV_LANG` (English if unset): one paragraph per approach (rationale + trade-offs + delivery plan), ending `Recommended approach: <name> — <one-line reason>`; never in outline.md.
   List "Accepted upstream inconsistencies and user course corrections" and the automatic A list in it per `upstream-inconsistency-pause.md`; a re-run after B revises the outline as a diff.

MOP-8. Write the chosen approach to `<OUTLINE_MD>` per the Output Schema. Always execute confirm-plan CPA-1+CPA-2 (artifact write + plan-link line).
   When `CHOSEN_APPROACH` differs from the Adopted approach, only the orchestrator rewrites (never re-prompt the planner): itemize it as the new Adopted approach, move the former one to Considered alternatives, rewrite `## Accepted Tradeoffs (outline)`, then rerun assemble-mandatory (MOP-4a) and pass its check.
   Gate check: apply skills/_shared/confirm-plan.md CPA-3 — run next-step --gate and follow GATE_ACTION.
   - **`GATE_ACTION=audit-wait` / `audit-block`:** follow CPA-3.
   - **`GATE_ACTION=proceed`:** emit one-paragraph prose summary and proceed without `<<WORKFLOW_CONFIRM_OUTLINE>>`.
   - **`GATE_ACTION=ask`:** follow the three confirm-plan CPA-3 steps — the plan presentation turn, then `echo "<<WORKFLOW_CONFIRM_OUTLINE: {one-line summary}>>"` alone — as the next message when the turn end is blocked, otherwise in the next turn; after Allow, co-emit the `make-detail-plan` Skill invocation. Revise → ask what to change, re-run outline-planner, loop back to MOP-7.

## Output Schema (`<OUTLINE_MD>`)

In `PLAN_LANG` (`.env`): H1 "Confirmed Approach" + `<session-id>`; `## Issues` (from MOP-4a; empty placeholder allowed for Path C); then **Adopted approach** (itemized per `agents/outline-planner/output-format.md`, never one paragraph), **Delivery plan** (triage rationale / execution order / split policy), **Considered alternatives (rejected)** (each with reason), **Reused existing utilities / building blocks**, **Confirmed non-goals** (only those added this stage), **Accepted Tradeoffs (outline)** (per MOP-4a).

## Rules

- **Chat output during the discussion loop**: only (a) one status line per round (`Round N: APPROVED` / `Round N: NEEDS_REVISION (proceeding)`), (b) the CPA-2 plan-link line, (c) the MOP-7 summary, (d) one concern summary block per exit-2/exit-6 cap-reach; diagnostics go to `<session-id>-outline-debug.log`.
- Write the MOP-3 and MOP-8 outline.md bodies in PLAN_LANG from the first draft.
- outline-planner and outline-reviewer never see implementation details — direction-level only.
- Only `make-detail-plan` completes `detail`; this skill completes `outline` via MOP-C1's `--advance --step outline --complete --next`.
- **Confirmation dialogs per run**: OFF mode fires none; ON mode fires only the MOP-8 `<<WORKFLOW_CONFIRM_OUTLINE>>` sentinel (`CONFIRM_OUTLINE=off` is the sole bypass); the orchestrator auto-selects the recommended approach (#1522). The AskUserQuestion accepting a `[glossary-drift ` concern unfixed does not count (`skills/_shared/glossary-drift-check.md`). <!-- askuser-none -->
- **`AskUserQuestion` is for choices, not content.** `question` is one sentence; option `description` ≤80 chars; approach bodies go in the MOP-7 prose. <!-- askuser-none -->
- Never pause for user confirmation during intermediate steps; update files silently and inform in plain text. Exceptions, pausing mid-round via AskUserQuestion: accepting a `[glossary-drift ` concern unfixed (`metadata.source=glossary-drift.accept-unfixed`, `skills/_shared/glossary-drift-check.md`), `metadata.source=upstream-copy.accept-unfixed` (`skills/_shared/no-upstream-copy.md`), and a `[upstream-inconsistency ` concern (`metadata.source=codex-review-loop.upstream-inconsistency`, `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`).

## Completion

MOP-C1. Judge the detail skip BEFORE completing outline: follow `skills/_shared/jev-two-stage-judge.md` with point=`detail-skip` stage=`outline` (finalize settles `detail`, not `outline`).
   Then, as a separate Bash call, complete `outline` and consume its `ACTION=` block: `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step outline --complete --next`; follow the returned `ACTION`/`NEXT_SKILL`/`NEXT_HINT`.
