---
name: review-plan-security
description: Codex-primary security review of the implementation plan across three axes before implementation.
model: sonnet
context: fork
---

Fix concerns and re-run, under a total of 2 rounds.

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/review-plan-security/scripts/review-plan-security-driver.js" --at start --session <session-id>`.
Follow what each call prints until it gives the `VERDICT` or stops.
Never set `CTX_CONCERNS_LOG`.
On exit 3, launch `plan-security-reviewer` subagent with the `rules/shell-commands.md` Subagent Dispatch Prompts line in its prompt.

- RPS-3: Triage each concern per `skills/_shared/priority-hierarchy.md`; exit 0 has none.
  - Reject a concern only when it demands reversing a decision settled in the approved intent.md / outline.md or the merged Accepted Tradeoffs file.
  - Take that file from `bin/resolve-accepted-tradeoffs-file`; in fallback, from the path passed in the prompt.
  - Never reject a concern about the consequences or residual risk of a settled decision.
  - Never reject because the plan does not address the topic.
  - Cite the specific governing decision in every reject; one without it is a procedure violation.
  - A HIGH reject needs the user's answer (`metadata.source=codex-review-loop.high-reject`).
  - Pass a fixed HIGH as fixed, never as a reject.
  - Keep a concern tagged `[upstream-inconsistency …]` out of this triage and follow the fork branch of `skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`:
    - Stop without the sentinel and return the three items of its fork section under `## Upstream inconsistency`, with only the `ask` rows of `list`.
    - The main conversation revises the detail for the `auto-a` rows, and after A / D per that procedure's table, then re-runs `/review-plan-security`.
- RPS-4: Present the surviving concerns with per-axis severity and proposed mitigations before implementation proceeds.
- RPS-5: Report the verdict.
  - APPROVED, including the all-rejected case: report no RISK items.
    - List every rejected concern beside the decision cited against it.
  - NEEDS_REVISION: summarize the RPS-4 mitigations.
