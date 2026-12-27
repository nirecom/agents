# Git Commands

## Commands for Other Directories

Outside the current working directory, always use `git -C <path> …`, never `cd <path> && git …`.

## Write Commands

Run git commands that modify state as **separate sequential Bash calls**, never chained.

## Force Push

- Force-push only as `git push --force-with-lease=<branch>:<sha> origin <branch>`.
  - Every other force, `+refspec`, delete, or mirror push is denied.
- Take `<sha>` with `git rev-parse origin/<branch>` right before the push.
- Feature branches: state the reason in the Bash description (e.g., "rebase rewrote SHA X → Y").
  - While `ENFORCE_WORKTREE=on`, push from a linked worktree.
- `main` / `master`: emergency only — user sets `ENFORCE_WORKTREE=off` → Claude executes the push → user restores `ENFORCE_WORKTREE=on`.
