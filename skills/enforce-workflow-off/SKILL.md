---
name: enforce-workflow-off
description: Suspend workflow and worktree enforcement for the current session (subsumes WORKTREE_OFF).
user-invocable: true
---

Last resort only, for the cases `rules/workflow-off.md` names.

## Suspending enforcement

- When the user invoked this skill, run `echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY: [{category}] {reason}>>"`.
  - Generate a 1-line reason describing the intended action.
- Never emit that sentinel on your own initiative.
- When YOU need an OFF departure, run `bash "$AGENTS_MAIN_ROOT/bin/request-off-mode-clearance"`; it mints the clearance the standard WORKFLOW_ENFORCE_WORKFLOW_OFF sentinel requires.
- When worktree isolation is the sole obstacle (e.g. `/worktree-end` × Windows CWD-lock recovery), run `echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF: {reason}>>"` instead.
- Never use WORKTREE_OFF for ordinary feature work, nor together with WORKFLOW_OFF, which subsumes it.

`{reason}` is mandatory and non-empty in every sentinel.
A WORKFLOW_OFF reason begins with `[category]`.
In the standard sentinel, spell it exactly as the `category` on its clearance token (EMERGENCY needs no token).

## Restoring enforcement

When the work ends, always emit the matching command, even if the work failed or you are about to stop:

- WORKFLOW_OFF: `echo "<<WORKFLOW_ENFORCE_WORKFLOW_ON: {reason}>>"` (or `/enforce-workflow-on`)
- WORKTREE_OFF: `echo "<<WORKFLOW_ENFORCE_WORKTREE_ON: {reason}>>"`

## Scope

Which hooks honour a marker: `docs/architecture/claude-code/marker-bypass-contract.md`.

## Sanctioned-command false-block recovery

When `enforce-worktree.js` unexpectedly blocks a sanctioned command (e.g. a documented step in a skill's cascade script):

1. Retry the command as-is.
2. If still blocked, file an issue via `/issue-create`.

Do NOT suspend enforcement to unblock a single command.
