# User Verification — Shared Protocol

`<<WORKFLOW_USER_VERIFIED: reason>>` is the user's **final** approval before release (merge or direct push).

## Who emits

Only `/get-release-approval` emits it, exactly once, after `/commit-push` opened the PR (pull_request path) and before `/merge-to-main`.

## Protocol

Run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" user-verified --at start --session "<session-id>"`.

- Follow each printed `NEXT_HINT` until it says the procedure ends.
- Ask the printed questions with AskUserQuestion; on `RUN_TL4=off` it raises none. <!-- askuser-none -->
- Never emit the sentinel before the printed continue condition holds.
- The reason is mandatory; `/get-release-approval` GA-3 owns its format.

## Web-merge channel

On `PREFLIGHT=web_merge_*`, in any mode:

- Raise no `AskUserQuestion` and never emit the sentinel; the human's merge on the web is the only approval. <!-- askuser-none -->
- Write the printed PR URL and note in the reply that starts the wait, which `/get-release-approval` owns.
