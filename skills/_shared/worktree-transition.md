# Worktree Transition — Shared Protocol

Every other location points here.
Never restate these procedures.

## Entry — after /worktree-start

Call the native `EnterWorktree` tool with the absolute worktree path decided at `/worktree-start` WS-3.
Pass that path in a background session too, even when Claude Code itself asks for a worktree; never call the tool without it.
Tool unavailable → start a new session with the worktree as its working directory.
  A Bash `cd` never binds the session.
Approve the upstream confirmation raised for a worktree under a `WORKTREE_BASE_DIR` outside `<repo>/.claude/worktrees`.
After entering, confirm once that `git rev-parse --show-toplevel` returns the worktree path.

## Exit — before session close

Call the native `ExitWorktree` tool right after `/worktree-end` WE-9.
Tool unavailable → skip silently.

## Recovery — blocked outside the recorded worktree

Enter the block reason's `Session worktree:` path per `## Entry`, then retry the blocked tool call.
Only when entry is impossible, emit `<<WORKFLOW_ENFORCE_WORKTREE_OFF: {reason}>>`.
Once that work is done, emit `<<WORKFLOW_ENFORCE_WORKTREE_ON: {reason}>>`.
Emit `<<WORKFLOW_ENFORCE_WORKFLOW_OFF: {reason}>>` only when a bypass wider than the worktree guard is required.
