---
name: sweep-plans
description: Delete stale non-plan session files under <PLANS_DIR>; plan and user-requested files only with --include-plan-and-user-requested and approval
user-invocable: true
model: sonnet
---

User flags: `--include-plan-and-user-requested`, `--dry-run`, `--sweep-age-days N`, `--ci-mode`.

## Procedure

SP-1. Run `bash "$AGENTS_MAIN_ROOT/bin/sweep-plans.sh"` with the user's flags verbatim.
   With `--include-plan-and-user-requested` and neither `--ci-mode` nor `--dry-run`, also pass `--gate-session "$CLAUDE_CODE_SESSION_ID"`.
SP-2. Show stdout verbatim; never summarize or filter it.
SP-3. Run the human gate on a `<<<APPROVAL-GATE-SP3` block, checking every Other token against the block's token rows:
   - Stop when stdout has no such block.
   - Note the block's `# gate-id:` value.
   - Ask one `AskUserQuestion` (`metadata.source=sweep-plans.delete`): "Delete every listed session" / "Delete nothing".
     - A subset arrives as tokens in Other.
   - Stop without deleting on "Delete nothing", or when any Other token is missing from the token rows.
   - Resolve `<PLANS_DIR>` per `skills/_shared/resolve-plans-dir.md`.
   - Write the approved tokens, one per line, to `<PLANS_DIR>/<session-id>-sweep-plans-approved-sessions.txt` with the Write tool.
   - Rerun SP-1's script with the flags below plus the user's `--sweep-age-days`.
     Show stdout verbatim.
     `--include-plan-and-user-requested --gate-session "$CLAUDE_CODE_SESSION_ID" --gate-id <noted value> --approved-sessions-file <that file>`

## Rules

- Never offer `--gate-session`, `--gate-id` or `--approved-sessions-file` to the user.
- Never write the gate artifact in the control dir; the script owns it.
- Never add `context: fork`: the human gate needs the parent conversation.
