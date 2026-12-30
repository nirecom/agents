# Plan impact judgment

## Why

A completed plan can change: the user edits it, or a later review sends the work back. Before #2929 the
downstream steps kept their `complete` status, so tests and code made from the old plan could reach a
commit. Resetting everything on each change would redo work the change does not touch.

So one change is judged once, from the plan diff: does a downstream plan, a test or the code need a fix?
If yes, the workflow returns to the most upstream step that needs one. If no, that answer is recorded and
the work goes on. The commit gate is the backstop: it blocks every commit, docs-only and WIP included,
until the change is settled.

`wf-meta` sessions (plans only, no tests or code) and sessions already handed over are not judged.

## Confirmed versions

A plan version is confirmed when its step (`clarify_intent`, `outline`, `detail`) is complete and approved.
`confirm-capture.js` finds that moment inside the append lock, so every writer is covered.

| Event | Fields |
|---|---|
| `plan_confirmed` | `step`, `artifact_sha256` |
| `plan_impact_verdict` | `key`, `versions`, `by` (`agent` / `user`), `result` (`none` / `return`), `return_step`, `reason`, `fixes` |

- The hash covers the same part of the plan as the approval, so an edit of `## Issues` is no new version.
- A batch that holds a `reset` confirms nothing: it only rewrites earlier steps as complete.
- The content is saved before the event is written. When the save fails, the whole batch fails, so a
  missing `plan_confirmed` always means a session older than this mechanism, never a lost version.
- A session without `plan_confirmed` is not held. Its next confirmation becomes the base.

`key` is 8 hex digits made from the latest confirmed versions and the position of the last one. A verdict
is recorded only when its `key` is current and every confirmed plan still has its confirmed content, so
an answer about an older version is refused. Confirming the old content again also changes the key.

## State of a change

`fold.js` reads the events only. Changes that arrive before the judgment are judged together. It keeps the
version to compare from (`base`), the latest confirmed version (`latest`), the step to reset to
(`reset_to`) and one of four states:

- `idle`: nothing is open.
- `due`: waits for a verdict.
- `returning`: a verdict asks for a return; waits for the reset.
- `returned`: the reset is done and the fix is in progress.

| What happened | `idle` | `due` | `returning` | `returned` |
|---|---|---|---|---|
| A plan is confirmed with new content | `due` when a downstream step is complete and a base exists, else the base moves | no change | `due`, the verdict is void | no change; `reset_to` is set when a downstream step is still complete |
| A plan is edited, not confirmed | no change | no change | no change | no change |
| Reset to `reset_to` or further upstream | no change | no change | `returned` | `reset_to` is cleared |
| Reset further downstream | no change | no change | no change | no change |
| Agent verdict `none` | refused | `idle` | refused | refused |
| Agent verdict `return` | refused | `returning` | refused | refused |
| User verdict `none` | refused | `idle` | `idle` | `idle` |
| User verdict `return` | refused | `returning` | `returning`, replaced | `returning`, replaced |
| `write_code` completes | no change | no change | no change | `idle` when `reset_to` is empty |

The base moves to the latest version only on the way back to `idle`. A reset or a restored plan text
therefore never closes a `due` change; only a verdict does.

## The answer

`evaluatePlanImpact` (`evaluate.js`) adds the current plan files to that state. `next-step` and the commit
gate both read this one answer, so they cannot disagree. The first match wins.

| Answer | When | `next-step` | Way out |
|---|---|---|---|
| `clear` | the session is exempt | unchanged | none needed |
| `wait-plan` | a confirmed plan was edited, cannot be read, or lacks its approval | runs or repeats that plan step | complete the plan step again |
| `reset` | `reset_to` is set | names the reset | the reset, or the user verdict |
| `judge` | the state is `due` | names `skills/_shared/plan-impact-judgment.md` | a verdict of the agent or the user |
| `clear` | none of the above | unchanged | none needed |
| `error` | an exception hides the state | `blocked` | remove the cause, or the user verdict `none` |

While the state is `returning` or `returned`, old evidence does not complete `write_tests`: committed tests
prove nothing about the changed plan. The step completes through `next-step --advance`.
With `CONFIRM_*` off, a confirmed plan is not completed again just because its file exists, for the same reason.

## Judging

`bin/workflow/plan-impact input` writes the diff of each changed plan and the list of changed paths.
The `plan-impact-judge` agent reads it with read-only tools and answers in a fixed form.
`bin/workflow/plan-impact record` parses the answer strictly and records it with `by: agent`. A refused
answer leaves the change unjudged. The agent searches unchanged files too, because a forgotten file is
exactly one that is absent from the path list.

During the fix, `next-step` prints the `FIX` places of the current step and the path of the plan diff.

## User verdict

`WORKFLOW_PLAN_IMPACT_USER_VERDICT` is the exit for the user: it settles the change or replaces a return
the user disagrees with. Every block except `wait-plan` prints it with the key filled in. It passes the
`permissions.ask` dialog, and its handler is the only writer of `by: user`; see
[accept-sentinel-gate.md](accept-sentinel-gate.md#plan-impact-user-verdict).

It also works when a saved version is lost or `fold.js` throws, because the key needs only the events.

## Files

All are control files; see [state-dirs.md](state-dirs.md).

- `<first_session_id>.control/plan-confirmed-<step>-<sha256>.md`: one confirmed version, shared by the
  session chain. The hash is checked at every read.
- `<sid>.control/plan-impact-input-<key>.md`: the input of one judgment.
- `<sid>.control/plan-impact-changes.md`: the diff shown during a fix, rebuilt each time `next-step` names it.
