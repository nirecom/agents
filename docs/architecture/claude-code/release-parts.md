# Release parts

One issue can be released as several PRs (#2581). Each PR is a release part: it has its own worktree, its own tests and
its own release approval, and it can be merged while the rest is still to be written.

Why: a large change reviewed and merged in one PR is hard to check and blocks the release until all of it is done.
A chain of issues would split one intent and one approved plan over several sessions.

An issue that declares no release parts behaves as it did before. So does a split that was cancelled before its first
release.

## What one issue keeps and what each part repeats

| Once per issue | Once per release part |
|---|---|
| `workflow_init` to `detail`, the intent and the plans | `branching_complete` to `cleanup` |
| The history entry and the close of the issue | The PR, its changelog entry, `user_verification` |
| `pre_final_report_gate`, `final_report` | The evidence of `/review-tests` and `/run-tests` |

## How a split is written down

The detail plan is where a split is decided. Its `## Delivery plan` holds one block per part, and `## Steps` repeats the
same headings to say which steps belong to which part.

```markdown
## Delivery plan
### Release part 1: <name>
- Removes old side: no
- Estimate (min/likely/max): tests 100/200/300, other 100/200/300
- Files:
  - path/relative/to/the/repo.js
```

- `hooks/workflow-state/release-parts/plan-form.js` is the only reader of this form. A malformed plan is refused when it
  is approved, with the line number.
- Numbers run 1, 2, 3 without a gap. A part that was released keeps its number.
- `Removes old side` marks a part that deletes what the earlier parts replaced. It matters when a split ends early.

The approval of the plan records the declaration. A plan approved again replaces it.

## Record

Events in the state event stream are the only record; nothing is kept in the intent or in the issue.

| Event | Holds |
|---|---|
| `release_parts_declared` | The parts of the approved plan and the commit of `main` at that time |
| `release_part_delivered` | The number, the completion report env and the History Notes of one merged part |
| `release_part_set_aside` | A branch that keeps work put off to a later part |
| `release_parts_checked` | The last look at the overlap with `main` |
| `release_parts_ended` | The final number of parts, whether to close the issue, and the follow-up issue |
| `release_size_choice` | The answer to an offer to split; nothing writes it yet |

`state-io/release-parts-fold.js` folds them, and `hooks/workflow-state/release-parts.js` answers every question about
them: which part is the current one, and whether parts are left. Nothing else counts events.

The fold reads only what follows the last boundary that ended an issue, so the parts of an earlier issue in the same
session never count. A session-downstream inherits the events, so it needs no file of the session-upstream.

## The boundary between two parts

`next-step` closes a merged part as soon as `cleanup` is complete and parts are left (`release-parts/boundary.js`).

- It uses the same `cycle_boundary` event as a new issue, with the reason `release-part`.
- The completion report of the part moves to the cycle archive. `branching_complete` to `cleanup` become pending again.
  Plans and their approvals stay.
- The part must have its `release_part_delivered` record first. Without it the PR would be missing from the history, so
  `next-step` stops and names the command that records it.
- The events are written last, in one batch. An interrupted boundary is finished by the next call.

## The link between a PR and the issue

A PR that is not the last one says `Refs #N`. A `Closes #N` there would close the issue with work left.

- `/commit-push` chooses the word from the state.
- `/merge-to-main` reads the title, the body and the closing references of the PR again before the merge. They can have
  been edited, or the split can have begun after the push.
- The history entry is written once, with the last part, and names every PR. Each earlier part writes the changelog only.

## Commands

`bin/workflow/release-part` holds every decision that is special to a split.

| Command | Purpose |
|---|---|
| `deliver` | Records a merged part. `/worktree-end` runs it; by hand it repairs a missing record |
| `split` | Starts a split at any point before the merge, and says which ways are open at that point |
| `split --set-aside` | Puts the work of later parts on a branch of its own |
| `overlap` | Compares the files of the parts left with what changed in `main` since the last look |
| `end` | Ends the split early, with the issue closed or kept open |

### Setting work aside

The whole work tree is saved as one commit on a new branch before any file is restored. Each file is compared with that
commit just before it is put back, and one difference stops the whole run. An existing branch is never overwritten.
`/worktree-start` of the next part offers the cherry-pick. No branch is deleted automatically.

The tests and reviews of the whole change do not stand for the smaller one. Setting aside therefore needs `write_tests`
to `run_tests` pending, and clears the baseline of the delta review.

### Looking at the rest again

After each boundary `next-step` asks for `overlap` once. The plan was approved against an older `main`, and another
session may have changed the same files. An overlap leads to a revised plan, or to `--no-change` when none is needed.
When the last look cannot be read, it counts as an overlap.

## Ending a split early

`/session-close` refuses while parts are left. The two exits are releasing them and `release-part end`.

| State of the current part | Recorded total |
|---|---|
| It has a worktree or an open PR, or is merged | Its own number |
| Not begun, and an earlier part is released | One less; the steps left are skipped |
| Not begun, and nothing is released | 0: the split is cancelled |

- When the forge cannot say whether a PR is open, `end` refuses. A wrong guess would drop a part that was begun.
- Leaving out a part that removes the old side needs a follow-up issue, because the old side stays in the product.

`/session-close` settles the issue in one place, `release-part-settle.js`. It looks at what is there and prints only what
is missing, so it can run again after an interruption.

- **Closed:** the history entry is written and the open issues are closed. The usual `/issue-close-finalize` follows.
- **Kept open:** one comment lists the PRs and the notes. The session that closes the issue later cannot read this
  state, so the comment is how the notes reach the one history entry.

On a forge other than GitHub, `/session-close` closes no issue and writes no comment. That was so before release parts.

## Readers of the whole delivery

- **Final report:** the earlier PRs of the same issue are listed under the PR URL.
- **PM:** `pm-notify delivery` holds while parts are left, and then counts all parts as one delivery
  ([contract](../cross-session-messaging/pm-notification-contract.md#release-parts)).
- **Abort:** a session with parts left is not delivered yet, so it can still be aborted.
- **Resume:** `/resume-session` says which part the session-upstream was at.
