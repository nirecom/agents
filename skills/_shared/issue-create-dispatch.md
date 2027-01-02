# Issue Create Dispatch (Phase 4)

`skills/issue-create/SKILL.md` owns the parent vetting and the stdout contract; its driver prints the dispatch call, the bulk manifest path and the record call.

## Final artifact

- Pass `--final-artifact <Phase 3 final artifact>` on every dispatch, bulk included, as a literal absolute path (no `$VAR` or `~`).
- Never pass a `--repo` or `GH_REPO` other than the artifact's `target_repo`.
- One artifact files at most once: retry with it only when the run created nothing.
  - After any create, re-file through a new survey and review.
- Dispatch only an artifact that `docs/architecture/issue-create-dispatch.md` "Final artifact and claim" accepts; the sole exit is WORKFLOW_OFF (`/enforce-workflow-off`).
- Under WORKFLOW_OFF, still pass `--final-artifact` when an artifact exists, skipped or invalid included.

## Verdict source and reopen flags

- `review.status` is `disputed` and the user chose the reviewer's verdict → dispatch on `review.verdict` / `review.target` / `review.children` / `review.related`.
- In that same case, a `reopen` also takes `--note`.
  - No other dispatch does.
- Build the note, never retype its fields: `node "$AGENTS_MAIN_ROOT/bin/github-issues/lib/validate-review-verdict.js" --format-note --from <final-artifact>`.
- Every `reopen` takes `--merged-finding-file`: write the proposal's full body to a temp file and pass it.
- Exit 3 (reopened, comment failed) → report the failure and leave the entry unannotated (`skills/_shared/notes-promotion.md` NP-10).

## After the dispatch

- Issues created here may be added to an existing session's `closes_issues` list (`rules/github-issues.md` "Session model").
- After exit 0 on `reopen`, `make-parent` or `bulk-sub-of`, send the recorded PM notifications per `skills/_shared/pm-notify.md` (fail-open).
