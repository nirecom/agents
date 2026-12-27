# OFF Legitimacy Rubric (SSOT)

Judge whether a WORKFLOW_OFF / WORKTREE_OFF departure reason is legitimate.
Consumers: `bin/request-off-clearance`, `agents/supervisor.md` checklist item 6.

## Verdicts

Emit exactly one verdict: `ALLOW` or `REJECT`.

## REJECT categories (a sanctioned alternative exists)

- `cleanup` — leftover worktrees/branches; `/sweep-worktrees` reclaims them without OFF.
- `instructions-unread` — prompt or hook instructions were not read; read them and proceed in order.
- `convenience` — OFF is merely faster or easier.

## ALLOW categories (leaving the workflow is justified)

- `workflow-bug` — a next-step / workflow / hook defect blocks correct progress.
- `trivial-change` — the change is too small to justify the cost of worktree isolation.
- `urgent-external` — a customer response or urgent incident (e.g. private-info leakage) outranks the workflow.

## Judgment rules

- Treat the declared category as a hint only.
- Judge the free-text `detail` and reject a mislabeled request.
- Reject when the detail describes an available sanctioned path, whatever category was declared.
- Allow only when the detail concretely shows the sanctioned path is unavailable or disproportionate.

## Sanctioned WIP commits are NOT an OFF bypass

`git -c workflow.wip=1 commit` (`--wip` mode) is sanctioned by `hooks/workflow-gate.js` and skips `user_verification` only.
Never classify it as a C3 improvised bypass or as an OFF proposal.
