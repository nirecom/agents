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
SP-3. Run the human gate on a `<<<APPROVAL-GATE-SP3` block; the driver checks every Other token against the block's token rows:
   - Stop when stdout has no such block.
   - Ask one `AskUserQuestion` (`metadata.source=sweep-plans.delete`): "Delete every listed session" / "Delete nothing".
     - A subset arrives as tokens in Other.
   - Write `{"output": <the whole block>, "flags": [<the user's flags>]}` to a file; for a subset, add `"tokens": [<each Other token>]`.
   - Run the command below and follow what it prints; it passes `--gate-id` and `--approved-sessions-file` itself.
     `node "$AGENTS_MAIN_ROOT/skills/sweep-plans/scripts/sweep-plans-driver.js" --at answer --session <session-id> --result <all|nothing|tokens> --input <file>`

## Rules

- Never offer `--gate-session`, `--gate-id` or `--approved-sessions-file` to the user.
- Never write the gate artifact in the control dir; the script owns it.
- Never add `context: fork`: the human gate needs the parent conversation.
