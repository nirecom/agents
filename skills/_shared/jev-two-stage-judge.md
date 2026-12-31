# JEV Two-Stage Judge

The caller names point `<P>` (`complexity-judge`, `outline-skip`, `detail-skip`) and stage `<S>`.
Output keys and exit codes: `bin/workflow/jev-judge` (SSOT).
Keep the caller's own `Model selected:` line unchanged.

1. Write `{"point": "<P>", "stage": "<S>"}` to a scratchpad file.
2. With the working worktree as cwd, run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" jev-judge --at start --session <SESSION_ID> --input <that file>`.
3. Follow each printed `NEXT_HINT` until it says the procedure ends.

- JJ-2: on `RESULT=need-subagent` it prints the values and rules of one dispatch, `subagent_type: <SUBAGENT>`.
  - Build that prompt per the Subagent Dispatch Prompts section of `rules/shell-commands.md`, with the `JEV_INPUT_FILE` path in it.
- JJ-5: on `RESULT=error` it prints the fail-safe; run it, and never settle the judgment yourself.
