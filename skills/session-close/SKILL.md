---
name: session-close
description: Orchestrate session close — Phase 2 issue close + Final Report — for pull_request, direct and WF-META sessions.
user-invocable: true
---

## Procedure

Run only after delivery completes:
- pull_request → `/worktree-end` has ended.
- direct → `merge_to_main` complete.

Start or resume with this, and follow what each call prints:
`node "$AGENTS_MAIN_ROOT/skills/session-close/scripts/session-close-driver.js" --at start --session <session-id>`

Other files name its parts by these ids:

- SC-3a: invoke `/issue-close-finalize --from-session` via the Skill tool only, never `bash` / `spawnSync`.
- SC-4+SC-5: dispatch the `session-close-gate` worker per `skills/_shared/worker-dispatch.md`.
- SC-6: render the Final Report and, as SC-6a, the alert findings per `skills/_shared/final-report-emission.md`.

## SC-8 — Promote residual WORKTREE_NOTES entries

At the printed notes step, follow `skills/_shared/notes-promotion.md`.
Its callsite is `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller session-close --session-id "<session-id>"`.

## Rules

- Never modify workflow state directly; `bin/session-close-complete.js` alone records the close (SC-9).
- On a fallback the driver did not report, run the command below.
  - `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter session-close`
