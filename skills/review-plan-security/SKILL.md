---
name: review-plan-security
description: Codex-primary security review of the implementation plan across three axes before implementation.
model: sonnet
context: fork
---

Review security implications of the implementation plan via Codex (round-continuing under a total of 2 rounds: fix concerns and re-run).

## Procedure

RPS-1. Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`. Identify the detail plan: the output of `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step detail`.
RPS-2. Invoke `"$AGENTS_MAIN_ROOT/skills/review-plan-security/scripts/run-codex-review-loop.sh"` (Bash), exporting `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR`. Pass `CTX_SURVEY_CODE`, `CTX_SURVEY_HISTORY` as env vars when available. The wrapper auto-exports `CTX_CONCERNS_LOG` from the ledger — do not set it manually (#2185).
  After each wrapper run, run `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format security-plan --stage review-plan-security --exit <rc> --control-dir <CONTROL_DIR>` (`<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`) and follow its ACTION and NEXT_HINT; the wrapper already saved the raw output, the concern summary and the check-finalized result.
  On exit 3, launch `plan-security-reviewer` subagent per the CLI; its prompt carries the `rules/shell-commands.md` Subagent Dispatch Prompts line.
RPS-3. Triage — per `skills/_shared/priority-hierarchy.md`, reject a concern only when it directly contradicts a decision already settled in the approved intent.md / outline.md (including the merged Accepted Tradeoffs file `bin/resolve-accepted-tradeoffs-file` builds — in fallback, the path passed in the prompt).
- Raising a topic the plan does not address is never grounds to reject.
- Rejecting obliges naming the specific governing decision; a reject carrying no cited decision is a procedure violation.
- Record each reject durably so it does not re-surface next round: `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format security-plan --id C<N> --reason "<cited decision>"` (#2185). A HIGH reject exits 4 without the user's grant: ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`), emit `WORKFLOW_HIGH_REJECT_ACCEPTED` on approval; a fixed HIGH uses `bin/concern-ledger-confirm-fixed`, never reject (#3229).
- A concern about the consequences or residual risk of a settled decision is no contradiction of it; only a demand to reverse the decision is.
- Forward each surviving concern to RPS-4.
- When every concern is rejected on a cited decision, treat the review as having no RISK items and go to RPS-5.
- A concern tagged `[upstream-inconsistency …]` stays outside this triage: follow the fork branch of [`skills/_shared/codex-review-loop/upstream-inconsistency-pause.md`](../_shared/codex-review-loop/upstream-inconsistency-pause.md) (stop without the sentinel, return the three items of its fork section under `## Upstream inconsistency`, with only the `ask` rows of `list`; the main conversation revises the detail for the `auto-a` rows).
- After A / D, the main conversation revises the detail per that procedure's table and re-runs `/review-plan-security`.
- exit 0 carries no concerns and skips RPS-3.
RPS-4. Present the surviving concerns with per-axis severity and proposed mitigations before implementation proceeds.
RPS-5. Summary — APPROVED (including the all-rejected case): report no RISK items, and on the all-rejected path also list every rejected concern beside the settled decision cited against it; NEEDS_REVISION: summarize the RPS-4 mitigations.

## Notes

The three security axes (Information Leakage / Third-Party Access / External Access) and their OWASP/CWE references live in the Codex prompt (`bin/review-plan-codex`) and the `plan-security-reviewer` fallback agent.
For code-level pattern scanning after implementation, use `/review-code-security`.
