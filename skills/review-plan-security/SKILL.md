---
name: review-plan-security
description: Codex-primary security review of the implementation plan across three axes before implementation.
model: sonnet
context: fork
---

Fix concerns and re-run, under a total of 2 rounds.

## Procedure

RPS-1. Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`.
   Get the detail plan path by `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step detail`.
RPS-2. Run the review.
- Run `"$AGENTS_MAIN_ROOT/skills/review-plan-security/scripts/run-codex-review-loop.sh"`, exporting `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR`.
- Pass `CTX_SURVEY_CODE` and `CTX_SURVEY_HISTORY` as env vars when available.
  - Never set `CTX_CONCERNS_LOG`.
- Get `<CONTROL_DIR>` by `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
- After each wrapper run, run the command below and follow its ACTION and NEXT_HINT.
  - `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format security-plan --stage review-plan-security --exit <rc> --control-dir <CONTROL_DIR>`
- On exit 3, launch `plan-security-reviewer` subagent with the `rules/shell-commands.md` Subagent Dispatch Prompts line in its prompt.

RPS-3. Triage each concern per `skills/_shared/priority-hierarchy.md`; exit 0 has none.
- Reject a concern only when it demands reversing a decision settled in the approved intent.md / outline.md or the merged Accepted Tradeoffs file.
- Take that file from `bin/resolve-accepted-tradeoffs-file`; in fallback, from the path passed in the prompt.
- Never reject a concern about the consequences or residual risk of a settled decision.
- Never reject because the plan does not address the topic.
- Cite the specific governing decision in every reject; one without it is a procedure violation.
- Record each reject by the command below.
  - `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format security-plan --id C<N> --reason "<cited decision>"`
- When a HIGH reject exits 4, ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`).
  - On approval, emit `WORKFLOW_HIGH_REJECT_ACCEPTED`.
- Close a fixed HIGH by `bin/concern-ledger-confirm-fixed`, never by reject.
- Forward each surviving concern to RPS-4.
- When every concern is rejected on a cited decision, go to RPS-5.
- Keep a concern tagged `[upstream-inconsistency …]` out of this triage and follow the fork branch of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`:
  - Stop without the sentinel and return the three items of its fork section under `## Upstream inconsistency`, with only the `ask` rows of `list`.
  - The main conversation revises the detail for the `auto-a` rows, and after A / D per that procedure's table, then re-runs `/review-plan-security`.

RPS-4. Present the surviving concerns with per-axis severity and proposed mitigations before implementation proceeds.
RPS-5. Report the verdict.
- APPROVED, including the all-rejected case: report no RISK items.
  - List every rejected concern beside the decision cited against it.
- NEEDS_REVISION: summarize the RPS-4 mitigations.
