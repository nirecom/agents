# Codex Launch

Every Codex review run starts through one function, so that failure causes stay readable and a
spent usage limit stops all reviews at once until it recovers.

## The single launch point

`bin/lib/codex-launch.sh` (source-only) is the only place that runs `codex exec`.
It owns the timeout launch, the usage-limit check and record, and failure classification.
Arguments pass through unchanged: sandbox mode, output handling and verdict parsing stay with
each caller, because the callers are too unlike to share more than the launch.

A new codex caller launches through it.
A direct `codex exec` would skip both the usage-limit check and the recording.

| Function | Contract |
|---|---|
| `cxl_check` | 0 = codex may be launched, 1 = a usage limit is in force |
| `cxl_exec <secs> <prompt> <stdout> <stderr> <args...>` | Returns codex's exit code; under a limit it launches nothing and returns 1 |

The result is left in `CXL_CLASS`, `CXL_RESET_AT`, `CXL_TEXT` and `CXL_LAUNCHED`, so neither
function may be called inside `$(...)`.
An unreadable state never blocks a launch.

## Failure classification

`bin/lib/codex-launch/classify.js` names a failed run so that its cause survives the run.
Exit 0 and the timeout codes (124, 127) are not classified.
Classes are tried in order: `usage-limit`, `auth-401`, `rate-limit`, `model-error`, `network`,
`unclassified`.

Only text that codex itself wrote is matched.
Its stderr echoes the prompt and can carry model text and tool output, any of which may contain
these phrases.

- Without the `OpenAI Codex v` header, codex stopped before the run: all of stderr is matched.
- With it, only the last `ERROR` line below the prompt echo is matched.
- When that line cannot be identified, the class is `unclassified`.

## The usage-limit record

The record is the file `codex-usage-limit` in the state root: `{"class":"usage-limit","resetAt":<ISO time>}`.

- Only a future `resetAt` is in force. An expired record is left in place and overwritten later.
- When two sessions record, the later time stays.
- The name has no `.`, which keeps it outside the age-based cleanup of the state root
  ([state-dirs.md](state-dirs.md)).

The recovery time is read from codex's own sentence, in two shapes only, in local time:
`try again at 3:04 PM` and `try again at Dec 14th, 2099 3:04 PM`.
A time that cannot be read this way, and an out-of-credits message (which names none), records
nothing: the next review simply tries codex again.
A guessed time would be worse, because a wrong one silently keeps every review off codex.

When the recorded time passes, reviews return to codex with no action.
`bin/codex-usage-limit-clear` removes the record for a limit lifted earlier
([ops.md](../../ops.md)).

The message a reader sees is one line starting `USAGE-LIMIT: `, built in
`bin/lib/codex-launch/limit-text.js`.

## Where callers check

Each caller checks before it spends work on a prompt, and leaves by its own existing path for a
codex that cannot be used.
The exception is the test-embed band check, which has to assemble the prompt first.

| Caller | Outcome under a usage limit |
|---|---|
| Shared reviewer (`codex-reviewer.sh`) | `cxr_exec` returns 2 with `CXR_KIND=usage-limit` |
| `codex_core_run` (`codex-core.sh`) | `FAILED` header carrying the message, returns 0 |
| `review-code-codex`, `review-plan-codex` | `FAILED` header carrying the message; checked ahead of the size caps |
| Grouped review (`review-groups/run.sh`) | The group fails with error kind `USAGE-LIMIT` |
| Issue survey verdict review | Final verdict `invalid` |
| `request-off-clearance` | Falls back to human approval; never auto-allows |
| `concern-ledger-confirm-fixed` | Refuses (exit 3) without building the request body |
| `supervisor-findings-codex` | `STATUS: FAILED` with a `reason:` line |
