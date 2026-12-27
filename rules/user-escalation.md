# User Escalation

Minimize interruptions: these rules govern when and how to ask the user to run a shell command.

## Decision Flow

Before presenting any command for the user to run, check in order:

| Question | If YES | If NO |
|---|---|---|
| Is it destructive (data loss, irreversible)? | Read `rules/ops.md` and follow its decision path first. | Continue ↓ |
| Can you execute it directly via a tool? | Do it — do not ask. | Continue ↓ |
| Are there ≥ 2 dependent steps? | Bundle into a single script (Rule 3). | Present one command (Rule 2). |

`rules/ops.md` is on-demand-only: Read it every time this file points at it.

**Diverged main worktree:** follow `rules/ops.md` "Diverged Main Worktree Recovery"; Rule 1 covers only the commands it marks sanctioned.

## Rule 1 — Autonomy-First

- Attempt execution via your tools before asking.
- Escalate only when the tool path is genuinely blocked.
- Never repeat an ask or re-package a blocked action; find a different approach.
- **Exception:** always escalate `rules/ops.md` categories A–F via Rule 2.

## Rule 2 — One-Command-at-a-Time

- Present exactly one command per ask.
- Wait for its result before the next.

## Rule 3 — Script-First

- Bundle ≥ 2 dependent non-destructive steps into a single script.
- Abort on failure: `set -euo pipefail` (bash) or `$ErrorActionPreference = 'Stop'` (PowerShell).
- Ask the user to report the output and exit code.
- Never bundle destructive steps.
  - Take the `rules/ops.md` decision path first.
- Read `rules/host-shell.md` before writing the script.

## Precedence

| Priority | Rule | Beats |
|---|---|---|
| 0 | `rules/ops.md` categories A–F — always escalate | Rules 1–3 |
| 1 | `rules/ops.md` — destructive ops decision path | Rules 1–3 |
| 2 | Rule 1 — Autonomy-First | Rules 2–3 |
| 3 | Rule 2 — One-Command-at-a-Time | Rule 3 |
| 4 | Rule 3 — Script-First | — |
