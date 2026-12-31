# Leftover Work and Recurrence Reports

For PM sessions and workflow sessions alike.
Who writes the issue: the filing order in your duties.

## Whether to keep it

- File or add an item only when it meets an adoption condition of `skills/_shared/review-criteria.md` `## Reporting minimum`.
- Never file or add a guess.
- Exempt an item the user directed.

## Where it goes

Leftover work is what an issue leaves undone when it closes.

- Add it only to an open issue without the `meta` label; check with `gh issue view <N> --json state,labels`.
- When the issue you found has the `meta` label, choose a fitting issue from its open sub-issues.
  - List them with `gh api "repos/<owner>/<repo>/issues/<N>/sub_issues" --paginate`.
  - When none fits, file the item with `/issue-create` as a sub-issue of that meta issue.
- Judge by the `meta` label alone, never by the title.
- A comment on a meta issue about its plan or policy stays allowed.

## Report a recurrence

- Report on the existing issue only when the same symptom actually happened again, even when it stopped no work.
- Write one line into a scratchpad file: whose session hit it, and what happened.
- Leave the session id and the marker out of it; the script adds them.
- Run `bash "$AGENTS_MAIN_ROOT/bin/github-issues/recurrence.sh" report --issue <N> --text-file <file>`.
  - For another repository's issue, add `--repo <owner/repo>`.
  - From a PM session, or for another session's defect, add `--session <sid>` of the session that hit it.
- Never post or repeat a report by hand; `RECURRENCE=already-reported` means that session is already counted.

## Weigh the reports (PM session)

- Run `bash "$AGENTS_MAIN_ROOT/bin/github-issues/recurrence.sh" count --issue <N>`; it counts the sessions that hit the defect.
- Never read a non-zero exit as 0.
- Place an issue with more reports earlier in the issue sequence table.
- Use the count only to raise priority; never drop or postpone an issue because its count is low.
- Put data loss and secret leaks first, even at one report.
