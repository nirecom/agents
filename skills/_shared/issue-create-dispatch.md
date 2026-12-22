# Issue Create Dispatch (Phase 4)

`/issue-create` Phase 4 detail. `skills/issue-create/SKILL.md` owns the dispatch call, the parent vetting, the stdout contract, the bulk manifest path and Phase 5.

## Final artifact

- Pass `--final-artifact <absolute path of the Phase 3 final artifact>` as a literal path on every dispatch, bulk included; the `enforce-issue-create` hook cannot read a `$VAR` or `~` path and blocks it.
- The dispatcher files only into the artifact's `target_repo` (Phase 0b) and exports it as `GH_REPO`; never pass a different `--repo` or `GH_REPO`.
- One final artifact files at most once: a run that created nothing releases it for a retry; a run that reached any create spends it, and a re-file needs a new survey and review.
- `review.status` must be `upheld` or `disputed`; any other status cannot dispatch outside the WORKFLOW_OFF exit.
- Under WORKFLOW_OFF (`/enforce-workflow-off`) still pass `--final-artifact` when one exists, skipped or invalid included: it carries `target_repo` to `GH_REPO`.

## Verdict source and reopen flags

- When `review.status` is `disputed` and the user chose the reviewer's verdict, dispatch on `review.verdict` / `review.target` / `review.children` / `review.related` instead.
- `--note` applies to `reopen` only, and only when `review.status` is `disputed` and the user chose the reviewer's verdict: build it with `node "$AGENTS_MAIN_ROOT/bin/github-issues/lib/validate-review-verdict.js" --format-note --from <final-artifact>` — never retype the fields, the note is a public record of what the artifact says.
- `--merged-finding-file` applies to every `reopen`: write the proposal's full body to a temp file and pass it; the file's text becomes one comment on the target; on dispatch exit 3 (reopened, comment failed) report the failure and leave the entry unannotated (`skills/_shared/notes-promotion.md` NP-10) so the next NP-7 pass retries it.

## After the dispatch

- Issues created here may be added to an existing session's `closes_issues` list (see `rules/github-issues.md` "Session model").
- After a dispatch with exit 0 on `reopen`, `make-parent` or `bulk-sub-of`, send the recorded PM notifications per `skills/_shared/pm-notify.md` (fail-open).
