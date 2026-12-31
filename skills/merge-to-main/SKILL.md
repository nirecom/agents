---
name: merge-to-main
description: Perform the approved delivery operation — merge the PR (pull_request path), bootstrap-push a new repo, or commit and push to the default branch (direct path)
user-invocable: false
---

## Procedure

Run this in the session's worktree, and follow what each call prints:
`node "$AGENTS_MAIN_ROOT/skills/merge-to-main/scripts/merge-to-main-driver.js" --at start --session <session-id>`

- After `/get-release-approval` approved an open PR, add `--input <file>`: scratchpad JSON `{"approved_pr": <the PR number in the GA-3 approval reason>}`.
- Issue the printed merge as one direct Bash call, never wrapped in a helper.
- After a partial delivery, begin again at `--at start`; every step is idempotent.

The PR state decides what the first call prints:

`OPEN` → the merge, or a stop when the human merges on the web.
`MERGED` → the remote head deletion.
`NONE` → the bootstrap push, only for an empty remote.
`CLOSED` or `UNKNOWN` → a stop.

Other files name its parts by these ids:

- MM-3: the merge of the PR, then the bootstrap push (MM-3b), the remote head deletion (MM-3c) and the PM notification (MM-3a).
- MM-4: the direct delivery, per `skills/_shared/commit-push-dispatch.md`.

## Rules

- Never merge or push before the approval is recorded.
- Never emit `<<WORKFLOW_USER_VERIFIED>>`; `/get-release-approval` owns it.
- Never force-push and never use `--admin` to bypass required checks.
- On fallback or step degradation, report it:
  `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter merge-to-main`
