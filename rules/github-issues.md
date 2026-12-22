---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# GitHub Issues Workflow

## Notation

GitHub Issues and PRs share the same number space. Distinguish them in prose:

- **Issues**: `#N` (no prefix)
- **Pull requests**: `PR #N`

## Session model

- Relation: 1 session = N issues (N ≥ 1) = N `history.md` entries = 1 PR.
- `closes_issues` source: the output of `bin/plan-artifact-path --step clarify_intent` (canonical parser: `hooks/lib/parse-closes-issues.js` — do not reimplement).
- `closes_issues` order: insertion order. All entries are semantically symmetric.

## Active task list

- GitHub Issues is the single source of truth for active tasks.
- `docs/todo.md` is a pointer only — no per-task entries kept locally.
- List open: `gh issue list --state open` or `gh issue view <N>`.

## Labels

| Label | Meaning |
|---|---|
| `type:task` | Normal task. Closed → FEATURE entry in `history.md`. |
| `type:incident` | Incident. Closed → INCIDENT entry in `history.md`. |
| `status:cancelled` | Cancelled without completion. Applied before close by `/issue-close-migrated`. |
| `status:migrated` | Merged into another issue. Applied before close by `/issue-close-migrated`. |
| `status:regressed` | Reopened after a prior close. Applied automatically by `/issue-create` reopen verdict. Kept on close as regression history. |
| `meta` | Planning/architecture issue with no implementation. Close via `admin_close_path`. Convention: `Group: ` title prefix. Sub-issues carry the actual work. |

- Apply labels: `bin/github-issues/sync-labels.sh` (reads `.github/labels.yml`, runs `gh label create --force`).

## Issue creation

`/issue-create` surveys existing issues, then dispatches one of five verdicts:

| Verdict | Action |
|---|---|
| `none` | Create a new standalone issue |
| `reopen` | Reopen an existing duplicate (with user confirmation) |
| `sub-of` | Create the new issue and attach it under an existing meta parent |
| `make-parent` | Create a meta parent plus the proposal as its child, and attach the existing siblings (user confirmation) |
| `sibling` | Create the new issue with `Related to #N` cross-reference in body |

- Enforce `type:task`; attach to Projects v2 automatically.
- File every non-incident issue through `/issue-create`; `hooks/enforce-issue-create.js` blocks any other Bash-tool create (`gh issue create`, `glab issue create`, `gh api` issue POST or `createIssue`) from any worktree, and a dispatch without an unspent reviewed `--final-artifact`.
- Incident issues: `gh issue create --label "type:incident"` directly (do not use this skill).
- Outside the workflow, the WORKFLOW_OFF exit (`/enforce-workflow-off`) lifts the create block.
- Non-GitHub remotes: skip the survey phase.
- Projects v2 attach failure is non-fatal: issue created regardless; re-run `gh project item-add 1 --owner nirecom --url <issue-url>` to recover.
- `severity:*` is judged only against HIGH in `skills/_shared/severity.md` (SSOT) — no script infers it.
- `make-parent` creates TWO issues: the meta parent (generated body, `meta` label, no severity) and the proposal verbatim as its child. stdout is parent first, child last.
- `sub-of` / `bulk-sub-of` verify the named parent at dispatch time via `bin/github-issues/lib/require-meta-parent.sh` — ineligible parent aborts before any issue is created.

## meta label and admin_close_path

- Title convention: `Group: ` prefix — applied automatically on the `/issue-create` `make-parent` route, by hand elsewhere.
- Close route: `admin_close_path` when OPEN + all sub-issues closed — no Phase 1 sentinel, no PR, no worktree required.
- G.5 cascade: auto-accepts meta parents (code-based; no `AskUserQuestion`).
- `historyEntry` in outcome JSON: `"skipped_admin_close"`.
- Body: do NOT carry sub-issue completion state (checkboxes, status columns). SSOT is each sub-issue's own state via GitHub's native sub-issue progress UI.

## Converting an issue into a meta parent

An issue that already carries implementation work is not a meta parent, and labelling it `meta` does not make it one — the label would only hide the work. Convert it in this order, or decline and let `make-parent` create a fresh parent instead.

1. Move the issue's own implementation work out into a new sub-issue (its Background/Changes go with it, verbatim).
2. Retitle the issue `Group: <theme>` and rewrite its body as a container: theme only, no implementation, no completion checkboxes.
3. Apply the `meta` label last — after steps 1 and 2, never before.

## Close path

- **Phase 1 (`/issue-close-stage`)**: run from linked worktree before PR merge — sub-issue gate, pending→appended sentinel, parent body update.
- **Phase 2 (`/issue-close-finalize`)**: run from main worktree after PR merge — parent update (Step G), close (Step H), resolved-by + appended sentinels (Step J), WIP clear (Step K).
- Merge SHA: resolved via `find-pr-by-marker.sh` using `<!-- issue-close-pr-of: <N> -->` marker added by `/commit-push`.
- `docs/history.md`: written by `/worktree-end` Step WE-17 from `WORKTREE_NOTES.md` bullets. `issue-to-history.sh` retained for `/issue-reconcile` and out-of-band repair only.
- `(no <Field> recorded)` marker spec and repair recipe: see the comment above `extract_field_or_marker()` in `bin/github-issues/lib/extract-field.sh`.

**Flow 1 — standard (Phase 1 then Phase 2):**
1. Run `/issue-close-stage <N>` from linked worktree (WF-CODE-9), before `/commit-push`.
2. Run `/commit-push` (pre-flights Phase 1 via `check-phase1-complete.sh`; appends `<!-- issue-close-pr-of: <N> -->` to PR body).
3. After PR merge: run `/issue-close-finalize --from-session` from main worktree.

**Flow 2 — `closes #N` auto-close (no Phase 1 ran):**
- Triage detects `CLOSED + (none)` → `auto_close_path`: parent update → resolved-by/sentinel comments → WIP clear.
- `docs/history.md` not written (`historyEntry=skipped_no_history_notes`). Use `/issue-reconcile` for backfill.

- `enforce-issue-close.js`: blocks bare `gh issue close` from the Bash tool; error message points at `/issue-close-finalize`.
- `enforce-issue-create.js`: the create-side counterpart; error message points at `/issue-create`.
- Out-of-band closes (web UI, mobile, scripts): bypass the hook — use `/issue-reconcile` for backfill.

## Sub-issues

- Use `gh api` directly (`gh` CLI lacks sub-issue support — cli/cli#10298).
- Attach: `POST /repos/{owner}/{repo}/issues/{N}/sub_issues` — `sub_issue_id` must be the child's integer databaseId (not issue number, not GraphQL node id).
- Fetch databaseId: `gh api graphql -f query='{ repository(owner: "OWNER", name: "REPO") { issue(number: N) { databaseId } } }' --jq '.data.repository.issue.databaseId'`
- Path param `{N}`: parent issue number. Pass `sub_issue_id` via `-F` (typed integer), not `-f` (string) — API returns HTTP 422 for string.
- Close gate (Step B): any child in `open` state blocks closing the parent. Cancelled/migrated children must be closed first (label alone is not enough).

<!-- dual-write period ended; docs/todo.md is now a pointer only (migrated 2026-05-14, issue #222). -->

## Environment

- `gh` must have `project` scope for Projects v2 (`/issue-create`).
- `AGENTS_MAIN_ROOT` must be set for `/issue-close-stage` and `/issue-close-finalize` (skills abort with clear error if unset).
- `gh issue close` from bash scripts (`close-completed.sh`, `close-not-planned.sh`) is invisible to `enforce-issue-close.js` — PreToolUse fires on the Bash-tool command head only, not subprocesses.
- `ISSUE_CLOSE_SKILL=1` is effective only in the hook's Node.js process (set at session launch). Bash-tool inline or `export` forms do not reach the hook process.
- `history.md` entries: English regardless of repo visibility. Issue body language is author's choice.

## Multi-repo leak prevention

When creating, editing, or commenting on issues or PRs in a PUBLIC repository, do not include names of or cross-references to PRIVATE repositories.
Do not paste private-repo issue or PR URLs, or `owner/private-repo#N` references, into any public outbound content.
Treat every public forge-write as potentially world-visible; omit private repo identifiers entirely.

## `<user>` block

- A `<user>`…`</user>` block is the user's own statement; never write a new one, even on request.
- Change or delete an existing block, or delete a comment or issue holding one, only through a user-approved dialog.
- Never change the title of an issue whose body or any comment holds a block.
- Enforced by `hooks/protect-user-block.js` and `bin/lib/gh-user-block-guard.sh`; `bin/user-block-guard` owns the judgment.
