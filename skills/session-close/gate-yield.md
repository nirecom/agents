# Gate Yield — run the pending reviews

Read the worker's `summary`, then launch every matching agent with the Agent tool:

| `summary` | Agent |
|---|---|
| `alert_phase: pending` | `supervisor` |
| `audit_phase: pending` or `audit_phase: in_progress` | `supervisor-audit` |
| `alert_phase: (corrupt)` | `supervisor` only |

- Do not launch an agent that is already running for this session.
- Get `<wsid>`, the file name before `-intent.md`, by the command below; on a non-zero exit use `UNAVAILABLE`.
  - `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent --session "<session-id>"`
- Put these three lines into the prompt:
  - `Session ID: <session-id>`
  - `Workflow session ID: <wsid>`
  - `Effective state session ID: <session-id>`
- For `supervisor-audit`, also copy every string of `audit_launch` in the gate JSON (`artifact_path`), one per line.
  - They are `State file:`, `Trigger:`, `Audit run ID:`, `Sub-checks:` and, when present, `Scope drift (undeclared files):`.
- Add the canonical line of `rules/shell-commands.md` `Subagent Dispatch Prompts`.

After every launched review has finished:
1. Dispatch the `session-close-gate` worker again, under a new `--seq`.
2. On another `yield`, apply this file again to the reviews still open.
3. On `proceed`, go to SC-6.

When the state is still `(corrupt)` after its `supervisor` run:
- Run `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity error --detail "supervisor state unreadable at session close" --reporter session-close`.
- Tell the user, then end the turn; the step stays open.
