---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# GitHub Issues Workflow

## Notation

Write an issue as `#N` and a pull request as `PR #N`.

## Session model

- 1 session = N issues (N ≥ 1) = N `history.md` entries = 1 PR.
- `closes_issues` source: the output of `bin/plan-artifact-path --step clarify_intent`.
  - Parse it only with `hooks/lib/parse-closes-issues.js`.
- Keep `closes_issues` in insertion order.
  - All entries are equal.

## Active task list

- GitHub Issues is the SSOT for active tasks.
- Add no per-task entries to `docs/todo.md`.
- List open tasks: `gh issue list --state open`.

## Labels

| Label | Meaning |
|---|---|
| `type:task` | Normal task; FEATURE entry in `history.md`. |
| `type:incident` | Incident; INCIDENT entry in `history.md`. |
| `status:cancelled` | Cancelled without completion; `/issue-close-migrated` applies it before close. |
| `status:migrated` | Merged into another issue; `/issue-close-migrated` applies it before close. |
| `status:regressed` | Reopened after a close; the `/issue-create` reopen verdict applies it. Keep it on close. |
| `meta` | Planning issue with no implementation; sub-issues carry the work. |

- Sync labels from `.github/labels.yml`: `bin/github-issues/sync-labels.sh`.

## Issue creation

- Create every non-incident issue through `/issue-create`, except under WORKFLOW_OFF.
- Create an incident directly: `gh issue create --label "type:incident"`.
- Judge `severity:*` only against HIGH in `skills/_shared/severity.md`.
- When Projects v2 attach fails, the issue still exists.
  - Run `gh project item-add 1 --owner nirecom --url <issue-url>`.

## meta label and admin_close_path

- Prefix the title with `Group: `.
  - Only `make-parent` does it for you.
- Close via `admin_close_path` when OPEN and all sub-issues closed: no Phase 1 sentinel, PR, or worktree needed.
- Never carry sub-issue completion state (checkboxes, status columns) in the body.

## Converting an issue into a meta parent

Never just label an issue that carries implementation work `meta`.
Convert it in this order, or let `make-parent` create a fresh parent:

1. Move its implementation work, Background/Changes included, verbatim into a new sub-issue.
2. Retitle it `Group: <theme>` and rewrite its body as theme only: no implementation, no completion checkboxes.
3. Apply the `meta` label last.

## Close path

1. **Phase 1**: run `/issue-close-stage <N>` from the linked worktree (WF-CODE-9), before `/commit-push`.
2. **Phase 2**: run `/issue-close-finalize --from-session` from the main worktree, after PR merge.

- After a close without Phase 1 (`closes #N` auto-close, web UI, mobile, scripts), backfill `docs/history.md` with `/issue-reconcile`.
- `/worktree-end` writes `docs/history.md`.
- Use `issue-to-history.sh` only for `/issue-reconcile` and out-of-band repair.
- To repair a `(no <Field> recorded)` marker, read the comment above `extract_field_or_marker()` in `bin/github-issues/lib/extract-field.sh`.

## Sub-issues

- Attach: `gh api -X POST repos/{owner}/{repo}/issues/<parent-N>/sub_issues -F sub_issue_id=<child-databaseId>`.
  - Never pass the id with `-f`.
- Use the child's integer databaseId, not its issue number or GraphQL node id.
- Fetch it: `gh api graphql -f query='{ repository(owner: "OWNER", name: "REPO") { issue(number: N) { databaseId } } }' --jq '.data.repository.issue.databaseId'`
- Close every child before its parent, cancelled and migrated ones included.
  - The label alone does not pass the gate.

## Environment

- `gh` needs the `project` scope for Projects v2.
- Write `history.md` entries in English, even in a private repo.
- The issue author chooses the issue body language.

## Multi-repo leak prevention

Never name, link, or cross-reference a PRIVATE repository in an issue, PR, comment, or other outbound content of a PUBLIC one.
This covers issue and PR URLs and `owner/private-repo#N` references.

## `<user>` block

- A `<user>`…`</user>` block is the user's own statement; never write a new one, even on request.
- Change or delete an existing block, or delete a comment or issue holding one, only through a user-approved dialog.
- Never change the title of an issue whose body or any comment holds a block.
