# Worker Dispatch Call Protocol

Worker names, payload fields, defaults, stdout shape: `hooks/lib/worker-dispatch-registry.js` (SSOT).

WD-1. Write `{"worker": "<worker-name>"}` to a scratchpad file, then run the line below and follow each printed `NEXT_HINT` until it says the procedure ends:
   `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" worker-dispatch --at start --session <session-id> --input <that file>`

- It prints `PLANS_DIR` and `TARGET_MAIN_ROOT`.
- Add `"dir"` for a sibling repository, one run per repository.
- Add `"timeout_seconds"` for `test-runner`.
- Session id unresolvable → use `unknown-session`.

WD-2. `<seq>` is the `"seq"` key of that input, passed on as `--seq`.

- Add `"seq"` when one skill dispatches the same worker more than once.
- Give every re-run a new `--seq`.

WD-BG. A `test-runner` whose `timeout_seconds` exceeds 570 runs in the background.

- Emit the printed `<<WORKFLOW_NEXT_STEP_PAUSE: {reason}>>` before it and `<<WORKFLOW_NEXT_STEP_RESUME: {reason}>>` after its completion notice.

WD-CP. The `commit-push` worker always runs in the background, with the same two sentinels.

## Naming

Mark the form on every dispatch line, exactly one marker per line:

- Plain-script worker (this protocol): the word worker next to the name — the `doc-append` worker.
- LLM subagent (`agents/<name>.md`): the word subagent next to the name — the `plan-skip-judge` subagent.
- Skill (`skills/<name>/SKILL.md`): the slash form — /commit-push.

## Rules

- Never add a redirect, pipe, `&&`, `;`, `cd`, env prefix, or `$VAR` to the printed dispatch command.
