---
name: session-close
description: Orchestrate session close — Phase 2 issue close + Final Report — for pull_request, direct and WF-META sessions.
user-invocable: true
---

## Pre-flight
- Run only after delivery completes:
  - pull_request → `/worktree-end` through WE-18a
  - direct → `merge_to_main` complete.
- Abort unless `AGENTS_MAIN_ROOT` is set.
- Run `node "$AGENTS_MAIN_ROOT/bin/pm-state" show --session "$CLAUDE_CODE_SESSION_ID"`.
  - On anything other than `{"pm":null}` (a PM whose `id` is null or archived included), stop.

## SC-0 — Resolve paths, then resume or start
Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`.
Resolve `<session-id>` from `$CLAUDE_CODE_SESSION_ID` with the fallback chain used by `--from-session`.
If unresolvable, abort with `session id unresolved — cannot render Final Report`.
Take `<CONTROL_DIR>` from `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id> --for-write`.
On a non-zero exit, abort.
Substitute all three as literals in every call; shell variables do not persist between Bash calls.
Run `node "$AGENTS_MAIN_ROOT/bin/verbatim-display" status --session "<session-id>" --kind final-report`.
- `STATUS=none` or `STATUS=unreadable` → SC-1.
- Any other `STATUS` → SC-6a.

## SC-1 — Detect the route
Run `node "$AGENTS_MAIN_ROOT/bin/session-close-detect-route.js" --session "<session-id>"`.
- `ROUTE=pull_request` → SC-2A.
- `ROUTE=direct` → SC-2B.
- `ROUTE=wf-meta` → SC-2C.

## SC-2A — Worktree path: reuse existing env JSON
Run `test -f "<CONTROL_DIR>/final-report-env.json"`.
- On a non-zero exit, abort with `ERROR: env JSON missing — /worktree-end must run first`.
- Otherwise go to SC-2D.

## SC-2B — Direct path: build minimal env JSON
Run `node "$AGENTS_MAIN_ROOT/bin/session-close-build-env.js" --direct --session "<session-id>"`.
A missing PR is expected.
- On a non-zero exit, surface stderr and abort.
- Otherwise go to SC-2D.

## SC-2C — WF-META path: write PR-less env JSON
Run `node "$AGENTS_MAIN_ROOT/bin/session-close-build-env.js" --wf-meta --session "<session-id>"`.
- On a non-zero exit, surface stderr and abort.
- Otherwise record this notice and go to SC-2D:
  node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity notice --detail "WF-META session: SC-2C path taken — env JSON written with empty PR fields" --reporter session-close

## SC-2D — Alert eligibility flag
On every route, run this and go to SC-3:
  node "$AGENTS_MAIN_ROOT/bin/supervisor-write-alert" --session-id "<session-id>" --set-alert-eligible-phase post_final_report_window

## SC-3 — Issue close dispatch
Run `node "$AGENTS_MAIN_ROOT/bin/parse-closes-issues" --session <session-id>`.
Inline its JSON number array (`[]` included) as `<ISSUES_JSON_ARRAY>`.
- On `ROUTE=wf-meta`, whatever the remote type, run the command below and skip to SC-6.
  - Never run `is-github-dotcom-remote` or `/issue-close-finalize`.
  - `node "$AGENTS_MAIN_ROOT/bin/issue-close-write-outcome.js" --wf-meta '<ISSUES_JSON_ARRAY>' "<CONTROL_DIR>/issue-close-outcome.json"`
- On the other routes, run `bash "$AGENTS_MAIN_ROOT/bin/is-github-dotcom-remote"`.
  - On its non-zero exit (non-GitHub remote), run the command below and skip to SC-6.
    - Never invoke `/issue-close-finalize`.
    - `node "$AGENTS_MAIN_ROOT/bin/issue-close-write-outcome.js" --non-github '<ISSUES_JSON_ARRAY>' "<CONTROL_DIR>/issue-close-outcome.json"`
  - On its exit 0:
    - With a non-empty array, go to SC-3a.
    - With `[]`, run the command below and skip to SC-6.
      - `node "$AGENTS_MAIN_ROOT/bin/issue-close-write-outcome.js" --session "<session-id>" --empty`

## SC-3a — Invoke /issue-close-finalize
Invoke `/issue-close-finalize --from-session` via the Skill tool only, never `bash` / `spawnSync`.
When it records failures in `<CONTROL_DIR>/issue-close-outcome.json`, go on to SC-4 all the same.
When it ends without writing that file, write a fallback by the command below.
- `node "$AGENTS_MAIN_ROOT/bin/issue-close-write-outcome.js" --fallback "<INTENT_MD>" "<CONTROL_DIR>/issue-close-outcome.json"`
- Get `<INTENT_MD>` by `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent --session "<session-id>"`.

## SC-4+SC-5 — Retrospective scan + Pre-Final-Report gate
Dispatch the `session-close-gate` worker per `skills/_shared/worker-dispatch.md`. Payload:
- `session_id`: `<session-id>`
- Omit `outcome_json_path`
- `plans_dir` and `artifact_dir`: the `PLANS_DIR` from WD-1, never the SC-0 `<PLANS_DIR>` literal
On `status: failed`, emit a `supervisor-report` warning and **STOP**:
- Never run SC-6.
- Tell the user to re-run `/session-close` manually.
On `status: complete`, read `gate_action` from `artifact_path` (gate JSON):
- `yield` → **STOP** here and follow `skills/session-close/gate-yield.md`; SC-6 does not run before `proceed`.
- `proceed` → SC-6.

## SC-6 — Final Report
Run `node "$AGENTS_MAIN_ROOT/bin/render-final-report.js" --session "<session-id>"`.
Follow `skills/_shared/final-report-emission.md` with `<name>` = `final-report` until `RESULT=BODY`.
On a non-zero exit, show its stderr to the user and end the turn; the step stays open.

## SC-6a — Alert findings
Run `node "$AGENTS_MAIN_ROOT/bin/session-close-render-sc7.js" --session "<session-id>"`, on a resumed close too.
Follow `skills/_shared/final-report-emission.md` with `<name>` = `session-close-findings` until `RESULT=BODY` or `RESULT=NONE`.
On a non-zero exit (the supervisor state cannot be read), follow the `(corrupt)` row of `skills/session-close/gate-yield.md`.

## SC-6b — Show the bodies
Take the latest `STATUS` of each body; count `RESULT=NONE` as `shown`.
- Any `unshown` → show every body that is not `shown`, Final Report first, in one last message.
  - When the turn resumes, restart at SC-0.
- No `unshown` but an `undecidable` → finish SC-7 through SC-9 first, then show each `undecidable` body in the last message.
- Otherwise → SC-7.

From SC-7 on:
- Run each command on its own.
- Skip a step whose result is already in this conversation.

## SC-7 — Close the review phases and notify the issues' PM
1. Run `bash "$AGENTS_MAIN_ROOT/skills/session-close/scripts/close-alert-phase.sh" "<session-id>" "<NOTES_BACKUP_PATH>"`.
   - On exit 3, restart at SC-0.
2. Run `node "$AGENTS_MAIN_ROOT"/bin/pm-notify record --point session-close --issue <ref>` once per `closes_issues` ref (empty → the workflow state's issue).
3. Send it and every pending notification per `skills/_shared/pm-notify.md`.
4. Run `node "$AGENTS_MAIN_ROOT"/bin/pm-notify close`; show its lines to the user as-is.

## SC-7a — PM completion report
Run `node "$AGENTS_MAIN_ROOT/bin/pm-instructions" --timing after-final-report` and follow non-empty stdout.
On a non-zero exit show its stderr line and continue.

## SC-8 — Promote residual WORKTREE_NOTES entries
Follow `skills/_shared/notes-promotion.md` from `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller session-close --session-id "<session-id>"`, then go to SC-9.

## SC-9 — Record the close
Run `node "$AGENTS_MAIN_ROOT/bin/session-close-complete.js" --session "<session-id>"`.
- On exit 3, do what its stderr lists, then run it again.
- On any other non-zero exit, show its stderr to the user and end the turn.

## Rules
- Never modify workflow state directly.
- On fallback or step degradation (synthetic outcome fallback, non-GitHub skip path), run the command below.
  - `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter session-close`
