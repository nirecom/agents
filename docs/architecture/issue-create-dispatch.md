# /issue-create dispatch internals

Behavior of `bin/github-issues/issue-create-dispatch.sh` and `bin/github-issues/issue-create.sh` that `/issue-create` (`skills/issue-create/SKILL.md`) relies on but does not direct.

## Final artifact and claim (#2831)

Why: a proposal must file once, into the repo it was reviewed for, and only after a review or the user's explicit approval to go without one.

- Final artifact: the output of `bin/github-issues/issue-review settle` ([issue-create-review.md](issue-create-review.md)), passed as `--final-artifact <path>`. `hooks/lib/issue-create-artifact.js` owns the validation. It accepts an artifact that carries `target_repo` (`owner/repo`, written by the survey worker, `make-empty-verdict.sh` or `run-placement.sh`) and meets one of these:
  - reviewed: `review.status` is `upheld` or `disputed`;
  - not reviewed: the session holds an unreviewed approval of the artifact's sha256 ([filing-approval.md](claude-code/filing-approval.md#unreviewed-approval)), and the claim CLI finds the title, body and manifest of the dispatch equal to the artifact's `filing_content`.
- Claim key: the sha256 of the artifact's bytes, so a copy of the file is the same claim. The record lives at `<state root>/issue-create-claims/<sha>.json`, created exclusively (`wx`), so of concurrent runs only one wins.
- Lifecycle: the dispatcher takes the claim (`active`) and exports it as `ISSUE_CREATE_CLAIM`. `issue-create.sh` records an attempt before each `gh issue create` and the created URL after it; without an active claim it exits 2. On exit the dispatcher settles the claim: no attempt recorded → released (a retry may claim it again); any attempt, or unreadable attempts → `spent` (never claimable again; a re-file needs a new survey and review). A run killed before its EXIT trap leaves the claim `active`.
- `reopen` creates nothing and takes no claim; it still validates the artifact and receives `GH_REPO`. An unreviewed `reopen` does take one and spends it at once, so that one approval reopens one issue.
- Target repo: the dispatcher exports `GH_REPO=<target_repo>` for every child script, and refuses a `GH_REPO` or passthrough `--repo` that names another repo. `sync-labels.sh`, `ensure-board-card.sh` and the project resolution follow `--repo` / `GH_REPO`, not the working directory's remote.
- WORKFLOW_OFF: the dispatcher and `issue-create.sh` skip validation and claim; an artifact passed anyway (skipped or invalid included) still sets `GH_REPO` from its `target_repo`.
- Bash-tool gate: `hooks/enforce-issue-create.js` blocks a raw create and a dispatch whose literal `--final-artifact` is invalid or already claimed; the dispatcher's own checks above stay authoritative against a race between the hook's peek and the claim.

## Projects v2 attach

The linked Projects v2 (owner, number, node id) is auto-resolved from the git remote via `bin/github-issues/lib/resolve-project.sh` (#641).
There are no hardcoded defaults: a repo without a linked Projects v2 skips the attach step with a warning.
The result is cached per `owner/repo` at `${WORKFLOW_STATE_DIR}/cache/project-resolve.tsv`.
Attach failure is non-fatal: warnings go to stderr; re-run `gh project item-add` manually to recover.

## Content Date field

When the resolved project has a field named "Content Date" of type `DATE`, the script sets it to the issue's creation date (`YYYY-MM-DD`).
The field id is discovered alongside the project node, so no env var override is needed.
A project without a Content Date field skips the step silently.

## Sub-issue API

The dispatcher calls `POST /repos/{owner}/{repo}/issues/{N}/sub_issues` with `sub_issue_id` set to the child's integer databaseId, passed via `-F` (integer type).
The databaseId comes from `gh api graphql -f query='{ repository(owner: "OWNER", name: "REPO") { issue(number: N) { databaseId } } }' --jq '.data.repository.issue.databaseId'`.

## Partial failure

GitHub has no transactions, so neither multi-issue verdict is atomic.

- `make-parent`: if a child attach fails mid-loop, the parent and the proposal already exist; their URLs are still emitted, and the dispatcher exits non-zero with retry instructions on stderr.
- `bulk-sub-of`: if any child create or attach fails, the URLs created so far are still emitted and recorded; the dispatcher writes retry info to stderr and exits non-zero. The manifest is kept so the rows not yet created can be identified; never re-run the whole manifest, because the created rows would be duplicated.
