---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Mid-Workflow Finding Capture

When you find an unrelated bug, a related follow-up, or a next-task candidate mid-workflow, record it at once in `<worktree>/WORKTREE_NOTES.md`.
Leave the filing decision to `skills/_shared/notes-promotion.md`, not to capture time.

Give every finding exactly one disposition (`T` = `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js"`):
- Fix in this PR — only a defect this PR created or worsened that meets `skills/_shared/review-criteria.md` `## Reporting minimum`:
  - Record it with `--pr-scope this-pr --loc "<path:line>"`, change that file, then run `T dispose "<notes>" key=<key> fixed`.
- File — an `other` finding, such as a pre-existing defect whose path you verified:
  - Add it to the existing issue that covers it; open a new issue only when none does.
  - Implement it in a separate session via `/workflow-init <N>`.
- Discard — a finding that fails the Reporting minimum: record it, then at once run `T dispose "<notes>" key=<key> discard`.

An unsettled `this-pr` finding blocks `write_code` completion, push, and release.
Settle it by an exit the refusal prints.

Never add a mid-workflow issue to the current session's `closes_issues`.
A finding that blocks the current work: run `node "$AGENTS_MAIN_ROOT/bin/filing-approval-dialog" blocking-file --title "<title>"`.
Pass its output unchanged to AskUserQuestion.
On approval run `/issue-create` from the linked worktree.
A `/issue-create` the user types needs no further approval.

Never write agents-repo improvements or findings to `~/.claude/projects/<project-slug>/memory/`; capture them here.

After `/worktree-end` Step WE-6, take findings directly to `/issue-create`.

Append only via the CLI; never hand-assemble an entry line:
- `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-append.js" --notes-path "<worktree>/WORKTREE_NOTES.md" --section <Section> --title "<one-line finding>"`
- Every section except `ManualReminders` also requires `--severity high|medium|low|not-defect --pr-scope this-pr|other`.
- Optional: `--instance "<observed instance>"`, `--loc "<path:line>"`, `--test-failure` (requires `--instance`).

Judge severity by `skills/_shared/severity.md`; a HIGH claim states its reason there.
Edit the file by hand only when the CLI is unusable.
An entry without markers reads as `medium` / `other`.

`--section` values:

- `BugsFound` — defects observed during the workflow
- `RelatedTasks` — adjacent work for a separate session
- `NextTasks` — follow-ups specific to the current change
- `ManualReminders` — actions only the user can perform; never promoted to an issue
