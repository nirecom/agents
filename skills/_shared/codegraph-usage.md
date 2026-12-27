# CodeGraph usage policy

For every agent whose `tools:` list carries `mcp__codegraph__codegraph_explore`.

- Call it once before a Read/Grep sweep of unfamiliar code, to locate the symbols worth opening.
- Call it again before concluding, to check the blast radius of the code you are about to change or review.
- Always pass `projectPath`: the repo root holding the code under work.
- During implementation that root is the linked worktree, never the main checkout.
  - A wrong root silently returns main's source.
- Tool, index or result missing: fall back to Read and Grep.
  - Never block, retry, or report it as a failure.
- Treat returned verbatim source as already Read.
  - Never re-verify it with grep.
- Read the file when the response flags it as stale: a staleness banner naming it, or "⚠ changed on disk after the last index sync".
- An auto-sync-disabled banner makes every file stale.
- Read the file when its source was not returned: a pointer-only entry, a trimmed section, or an exhausted explore budget.
