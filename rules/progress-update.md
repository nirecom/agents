# Progress Update

`<rootSid>-session-progress.md` is the main conversation's own record of where the work stands, from which a fresh session resumes.

## Where the file is

Get the path with `node "$AGENTS_MAIN_ROOT"/bin/progress-file path --session <sid>`; never build the file name yourself.

## What to write

Rewrite the `Current state` section on every update: what is being done now and what comes next, in a few lines, never as a diary or dated entries.

Keep `Current state` within the `progress` limit of `rules/coding/file-split.md` (Pattern E).

Point the `Plan files` lines at the plans this session writes.
Every generation, a session-downstream included, writes them under the first_session_id name.

Under `Facts to carry over`, add only facts a fresh session cannot recover from any other file:
- `User decisions` — a decision the user made in conversation that no artifact records yet.
- `Deviations` — a workaround, a fallback, a scope expansion, a flaky result.
- `Rejected approaches` — what was rejected, and why.
- `Open questions` — a question carried forward to the next session.

Never write:
- the content of the intent, outline, or detail plan — write where the plan file is;
- workflow step state, step completion reports, or approvals;
- a fact already recorded in substance, even with different wording.

## How to write

Write with the Edit tool on session-progress.md; never write these facts as state handoff records.

Keep the template's section headings.
Add bullets under the matching kind.

Write nothing to the user about the update.

## When to write

Write a fact at the moment it happens; do not wait for a request.

- When a `[progress check]` request arrives, update the file if anything changed since the last update; otherwise write nothing and continue.

When the request also says to tell the user something, say only that one sentence.

Run the same check when the context window is nearly full or the session is being handed to another agent.

Take stock of the whole file right before a session handover and right after a resume, automatic or manual alike:
- Remove what is no longer true or needed.
- Add what the next session needs and no other file holds.

## Who writes

Only the main conversation writes session-progress.md.

A subagent never writes it and never acts on a `[progress check]` request.

## Readers

When reading session-progress.md, treat it as the model's own record, not as evidence.
