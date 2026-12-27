# JEV Two-Stage Judge

The caller names point `<P>` (`complexity-judge`, `outline-skip`, `detail-skip`) and stage `<S>`.
Output keys and exit codes: `bin/workflow/jev-judge` (SSOT).
Keep the caller's own `Model selected:` line unchanged.

## JJ-1 Query

- Run, with the working worktree as cwd: `node "$AGENTS_MAIN_ROOT/bin/workflow/jev-judge" query --session "<SESSION_ID>" --point <P> --stage <S>`.
- Read `RESULT`, `TICKET`, `SUBAGENT`, `JEV_INPUT_FILE`, `ANSWER_FILE` and `SOURCES_DIR` from its output.
- `RESULT=final`: go to JJ-3.
- Exit 2 or 3: go to JJ-5 with TICKET `-`.

## JJ-2 Subagent (only on `RESULT=need-subagent`)

- Dispatch `subagent_type: <SUBAGENT>`.
- Build its prompt per the Subagent Dispatch Prompts section of `rules/shell-commands.md`.
- Pass the `JEV_INPUT_FILE` path and tell the subagent to read it first.
- Pass the `SOURCES_DIR` path.
  - Never name the judgment target in the prompt.
- Tell it to read only full copies listed under the header's `sources`, and only when a section is truncated or absent or the Jev input alone cannot decide.
- Tell it to answer undecidable when it needs a truncated or absent section listed under `sources_unavailable`.
- Tell it to return the answer on its last line.
- Write that answer to `ANSWER_FILE` with the Write tool; write `NO_ANSWER` when it is empty.
- Never put the answer text on a command line.

## JJ-3 Finalize

- Run `node "$AGENTS_MAIN_ROOT/bin/workflow/jev-judge" finalize --session "<SESSION_ID>" --ticket <TICKET>`.
- On any exit other than 0 or 4, re-run the same command exactly once.
- `RESULT=ok`: go to JJ-4.
- `RESULT=error` (exit 4), or still no exit 0 after the re-run: go to JJ-5.

## JJ-4 Downstream (`RESULT=ok`)

- On `FALLBACK=<reason>`, show the reason to the user, run /supervisor-report with REASON=<reason>, and go on below unchanged.
- Pass the `SIGNALS_CSV` printed by finalize, never the fixed signals file; when it is empty, pass `--signals ""`.
- complexity, `SETTLE=ok`, stage `complexity`: run `node "$AGENTS_MAIN_ROOT/bin/workflow/record-complexity-evaluation" --session "<SESSION_ID>" --signals "<SIGNALS_CSV>"`.
- complexity, `SETTLE=ok`, any other stage: run `node "$AGENTS_MAIN_ROOT/bin/workflow/derive-complexity-level" --stage <S with _ for -> --signals "<SIGNALS_CSV>"` and use its `model=`.
- complexity, `SETTLE=superseded`: stop this step; do not write any file, record or derive.
  Never go to JJ-5.
  Run /supervisor-report with REASON=complexity-superseded, then run `next-step` and follow it.
  When the step is still current, restart it from JJ-1.
- skip: follow `SKIP=`; finalize has already settled the step.
- detail-skip: take no action on `DETAIL_FORM=`.

## JJ-5 Fail-safe

Report every case with /supervisor-report and a REASON.

- complexity: run `node "$AGENTS_MAIN_ROOT/bin/workflow/jev-judge" failsafe --session "<SESSION_ID>" --point complexity-judge --stage <S> --ticket <TICKET|->`.
  `SETTLE=ok`: pass its `SIGNALS_CSV` to the JJ-4 complexity `SETTLE=ok` downstream.
  `SETTLE=superseded`: stop exactly as the JJ-4 complexity superseded case.
  Exit 2 or 3: write nothing and do not stop.
  Then, outside stage `complexity`, use `derive-complexity-level --stage <S with _ for -> --signals "S0-undecidable"` for this run only.
- skip: run `node "$AGENTS_MAIN_ROOT/bin/workflow/jev-judge" failsafe --session "<SESSION_ID>" --point <P> --stage <S> --ticket <TICKET|->`.
  Whatever its exit, treat the result as `SKIP=false` and run the skip-judged step.
