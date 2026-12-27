# User Verification — Shared Protocol

`<<WORKFLOW_USER_VERIFIED: reason>>` is the user's **final** approval before release (merge or direct push).

## Who emits

Only `/get-release-approval` emits it, exactly once, after `/commit-push` opened the PR (pull_request path) and before `/merge-to-main`.

## Preflight — risk-category gate

Run once: `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/preflight.sh" --session "<session-id>"`.
It prints `RUN_TL4=`, `GATE_RC=`, one `CATEGORY: <token>\tQUESTION: <text>` line per matched category, `PREFLIGHT=` and `PREFLIGHT_REASON=`.
A bug-fix session also prints `PREFLIGHT_NOTE=`; write the text after it where "Protocol" or "Web-merge channel" says.
Below, "log" means append the category to `WORKTREE_NOTES.md ## Unverified Categories`.

### RUN_TL4 gate (precedes all modes)

- `OFF` → raise no `AskUserQuestion`, skip the mode branches below, and proceed to Protocol: <!-- askuser-none -->
  - log each category with the annotation `skipped: RUN_TL4=off (TL4 verification not enabled)`;
  - when `GATE_RC` is 2 or 3, emit one stderr warning instead of logging.
- `ON` or `ERROR` → run the branches below.

### Interactive mode (default)

- **Zero matches** → proceed to Protocol.
- **One match** → single-choice AskUserQuestion (`metadata.source=user-verified.tl4-single`) with the `QUESTION:` text.
  - Options: `Yes — verified` / `No — skip verification this time`.
  - On `No`, log it.
- **Multiple matches** → one multi-select AskUserQuestion (`metadata.source=user-verified.tl4-multi`).
  - Options: one per category (label = `QUESTION:` text), plus `Skip all — proceed without verification`.
  - Log the unselected ones.
- Proceed to Protocol whatever the answer.

### Non-interactive mode

When `$CI` or `$CLAUDE_NON_INTERACTIVE` is set:
- Skip AskUserQuestion. <!-- askuser-none -->
- Per matched category, emit on stderr `WARNING: verification-gate category <token> not interactively confirmed (non-interactive mode).` and log it.
- Proceed to Protocol.

### Web-merge channel

On `PREFLIGHT=web_merge_*`, in any mode:

- Raise no `AskUserQuestion` and never emit the sentinel; the human's merge on the web is the only approval. <!-- askuser-none -->
- Log each matched category.
- In the reply that starts the wait (`/get-release-approval` owns it), write the PR URL, then the text after `PREFLIGHT_NOTE=` verbatim on its own line, outside any code fence.

### Failure mode

On `GATE_RC=3`:
- Interactive → ask "Verification gate could not run — proceed anyway?" (Yes/No).
- Non-interactive → emit a warning and proceed.

## Protocol

Present the PR first: run `node "$AGENTS_MAIN_ROOT/bin/pr-link" --session "<session-id>"`.
Write its `pr: <url> (#<N> <sha7>)` line verbatim as the last line of your reply and end the turn there.
When the preflight printed `PREFLIGHT_NOTE=`, write the text after it verbatim on its own line right before the `pr:` line.
When it prints no `pr:` line, follow the guidance it prints; write neither the line nor the PR URL, and do not echo the sentinel.
When the Stop hook's continue does not come, wait for the user's reply, then write the line again and end the turn.
Echo the sentinel only after that continue (under `WORKFLOW_OFF`, after the user's reply), as its own Bash call:

    echo "<<WORKFLOW_USER_VERIFIED: {reason}>>"

The reason is mandatory; `/get-release-approval` GA-3 owns its format.
Set the Bash `description` to the same sentence, PR URL included.
When a hook denies the echo, follow the exits the denial names.
Never pre-print the dialog's staged files or `pr=` line in chat.

**User answers the dialog**

- **Allow** → proceed to `/merge-to-main`.
- **Deny** → answer the user's comment and end the turn; do not echo until the `Stop` hook asks for it.
