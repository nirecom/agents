# Workflow Session Override (WORKFLOW_OFF)

Suspends workflow enforcement for the current session.

## When to use

- Use for trivial 1-file edits in private repos, `.env` adjustments, and maintenance commits where full workflow overhead is disproportionate.
- Do NOT use for changes that touch public APIs, security boundaries, or shared infrastructure.
- Do NOT use to unblock a single hook-blocked sanctioned command: it masks the root cause.
- To lift only the worktree isolation (WORKTREE_OFF), use the same skill.
  - WORKFLOW_OFF subsumes WORKTREE_OFF.

With `AUTO_MERGE_PR=off`, only the human merges a pull_request delivery, on the web, even under this marker.

Sentinels, reason format, and the mandatory restore step: `/enforce-workflow-off`.
Which hooks the marker bypasses: `docs/architecture/claude-code/marker-bypass-contract.md`.
