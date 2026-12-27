# Worker Dispatch Call Protocol

Worker names, payload fields, defaults, stdout shape: `hooks/lib/worker-dispatch-registry.js` (SSOT).

WD-1. Run `node "$AGENTS_MAIN_ROOT/bin/worker-dispatch-paths"`.
   Read `DISPATCH` / `TARGET_MAIN_ROOT` / `PLANS_DIR` from its output.

- For a sibling repository, pass its directory as the sole argument.

WD-2. Write the draft (Write tool) to `<PLANS_DIR>/<session-id>-worker-<worker-name>[-<seq>].draft.json`, then publish it.

- Publish: `node "$AGENTS_MAIN_ROOT/bin/worker-dispatch-payload" --session <session-id> --worker <worker-name> [--seq <n>] --draft <draft-path>`.
- Take the WD-3 `<payload-path>` from its `PAYLOAD=<path>` line.
- Add `<seq>` when one skill dispatches the same worker more than once.
- Session id unresolvable → use `unknown-session`.
- Never put a control path (state/outcome file) in the payload.

WD-3. Dispatch (Bash) with exactly this command, using literal absolute paths:

    node "<DISPATCH>" <worker-name> "<TARGET_MAIN_ROOT>" "<payload-path>"

WD-4. Read the rendered contract from stdout.

- Exit 0: contract rendered, including `status: failed`.
- Exit 1: payload already dispatched.
  - Publish a new `--seq`.
- Exit 2: no worker ran — wrong arity, unknown worker name, or `<TARGET_MAIN_ROOT>` is not a main worktree.

WD-5. Dispatch once per repository.
   For a sibling repo, restart from WD-1.

WD-BG. Background dispatch — `test-runner` only, when `timeout_seconds` exceeds 570:

- Emit `<<WORKFLOW_NEXT_STEP_PAUSE: {reason}>>`, then run the WD-3 command with `run_in_background: true`.
- After its completion notice, emit `<<WORKFLOW_NEXT_STEP_RESUME: {reason}>>`.
- Run once, in the foreground: `bash "$AGENTS_MAIN_ROOT/skills/run-tests/scripts/show-dispatch-outcome.sh" --session <session-id>`.
- Read every printed block (one per unconsumed dispatch).
- `OUTCOME=present`: handle the YAML after that block's `---` as the WD-4 stdout.
- `OUTCOME=absent`, `untrusted` or `scan-failed`: surface `OUTCOME_REASON` and treat the run as `status: runner-error`.
- To re-run, publish a new `--seq` payload.
- Never use the background task's output file as evidence of the result.

WD-CP. Background dispatch — the `commit-push` worker, always:

- Pause, run and resume as in the first two WD-BG bullets.
- Read the output the completion notice points to.
  - Handle its `status:` / `summary:` / `artifact_path:` lines as the WD-4 stdout.
- No `status:` line: show the output's tail, record blocked, and stop.
- To re-run, publish a new `--seq` payload.

## Naming

Mark the form on every dispatch line, exactly one marker per line:

- Plain-script worker (this protocol): the word worker next to the name — the `doc-append` worker.
- LLM subagent (`agents/<name>.md`): the word subagent next to the name — the `plan-skip-judge` subagent.
- Skill (`skills/<name>/SKILL.md`): the slash form — /commit-push.

## Rules

- Never add a redirect, pipe, `&&`, `;`, `cd`, env prefix, or `$VAR` to the WD-3 command.
- Never write the payload directly — only via `bin/worker-dispatch-payload`.
- Never retry a `status: failed` by loosening the payload — surface the summary and stop.
