# Review baseline

## Why

Before #2929 every codex review round re-sent the whole reviewed input: the plan draft, every
test target, every changed path. Round 2 and any review after a fix paid for the full input again,
and the reviewer re-judged text it had already approved. The review baseline records the version a
review round actually saw, so the next round sends only what changed since then.

## What is recorded

`bin/review-baseline` (lib: `bin/lib/review-baseline/`) owns one record per session and format:

- The reviewed version is a commit on `refs/agents-review/<firstSid>/<format>`. The ref lives in the
  common git dir, so every worktree of the repository reads the same record. Its tree holds the blob
  of each path the round sent, taken when the reviewer was shown it, so an edit made while the round
  runs counts as a later change. The commit message carries `review-head: <HEAD>` and the run id of
  the round, which ties the version to that round's row.
- `<format>-review-sent.json` in the control dir holds what one round sent (entries, modes, the
  withheld and dropped paths, the base tree). `record` turns it into the next commit, laid over the
  previous record's tree, and moves the ref only when it still holds the commit read
  (`update-ref <new> <old>`).
- `<format>-review-dropped.json` holds the paths no review has covered yet: over the input limit,
  withheld from a test review, sent and not confirmed as read ([review-groups.md](review-groups.md)),
  or changed in a round that ended without a review of the change (a refused extra delta, a fallback
  scanner that did not cover it). It is `pending` until accepted; an accept
  stamps `accepted_at`, and `over_limit` marks an input that no re-run can send. A round sets the mark
  when every path it leaves Dropped is one that cannot be sent.

A record older than the session's latest downstream reset (`workflow-init-downstream-reset`) reads
as absent, so a reset discards it even when the ref was not cleaned. `clear` deletes the session's
refs and sent records after the reset and in the worktree-end cleanup.

The ref, both control files and the round rows are named after the `first_session_id` of the session
chain. In a session-downstream the input assembler and the gate hold the CC session id while the loop
holds the plan-artifact prefix; the shared name is what makes them read the same record.

The record is used only when the caller passes `--repo-root` explicitly; the loop never guesses the
repository from the working directory (CPR-UNV: an explicit exception with a named boundary).

## Round scope

`scope` (pure decision in `scope.js`) picks the next round's scope from the record and the round
record (`bin/review-rounds`, schema v3, which stores the scope of every row):

| Scope | When | What is sent |
|---|---|---|
| `full` | no record | the whole input |
| `unchanged` | recorded, nothing changed | nothing; the loop returns the last exit without a reviewer run |
| `delta` | recorded, changed, the current cycle has no row or its last row did not pass | the diff since the record |
| `extra-delta` | recorded, changed, the last row of the cycle passed | the diff, as one extra round after completion |

An extra-delta round is the first and only look at a change made after approval, so for the plan and
test-review formats it takes new findings in the form of round 1, with IDs that continue the ledger's.
Open concerns its answer does not mention stay open. It is judged outside the round cap, since the
downgrade of a MEDIUM at the cap would approve a finding nobody has handled; a finding that asks for a
revision ends it with exit 2, because no round follows.

A second extra-delta in the same cycle is refused (`extra-exhausted`): no reviewer runs, the changed
paths are recorded as Dropped, and the loop exits 2. The change can then be accepted or undone.

A recorded version whose round has no row is an error (exit 11): the verdict on that version is lost,
and the row of an earlier version must not answer for it. A version recorded before the run id existed
reads the same way.

The review_tests input (`bin/assemble-test-review-input.js`) reuses the same record. The review-scope
manifest is written only when a review is accepted, so after a rejected round the record alone
decides that the next input is a delta. With no manifest and nothing changed the input stays full:
`unchanged` would read as an approval that round never gave. The input only
lists the targets, in a full and in a delta review (`skills/_shared/test-review-input-contract.md`);
the sent record holds the base version of each target, from which the diffs are built. How codex gets
the diffs of a test or code review: [review-groups.md](review-groups.md).

The CC fallback receives its input through `FALLBACK_INPUT=<path>`: one for a plan format, and one per
file group for security-code and test-review ([review-groups.md](review-groups.md#the-claude-fallback)).
For security-code and the plan formats the brief also writes the sent record, in a full review too, so
the fallback verdict records the version the input showed, not the version at report time.

A grouped fallback report enters the loop only with the run that a brief started and the settle CLI
finished; without it the loop ends with exit 4 and asks for a new brief. Any other round that commits
must have the sent record; without one it is exit 11 and names the missing step. Two cases keep a stale
record out: a security-code codex round deletes a leftover one before it starts, and one older than the
latest downstream reset reads as absent.

After a grouped fallback round only the files its settled result names as reviewed enter the recorded
version; the others become Dropped. A round nobody reviewed (ABSENT) records no version and leaves
every path its inputs showed Dropped. Merged-in paths, which no input showed, are never among them.

### Incomplete reviews

A codex round is PARTIAL when its report has a `TRUNCATED` or `BASE-<STATE>` scope line. At the round
cap, open MEDIUM concerns are normally accepted and the round approves. A PARTIAL round does not get
that: it ends with exit 2 and leaves the ledger open, because nobody can tell what the unread files would
have added. An open LOW of an earlier round that the PARTIAL round did not report again (stale) is not
closed either: the round ends with exit 1, or exit 2 at the cap. In every other case, a PARTIAL round
without open concerns included, the ordinary verdict stands, and the unread files are held by the
Dropped record.

A fallback round gets its level from the settled result, or from `--prestaged-exec` when its input has
no groups. One rule (`bin/lib/codex-review-loop/fallback-coverage.sh`) gives the verdict:

| Level | Open concern | Round left | Last round (cap or extra delta) |
|---|---|---|---|
| COMPLETE | any | the ordinary verdict | the ordinary verdict |
| PARTIAL | yes, a LOW included | exit 1 | exit 2, or 6 for a HIGH |
| PARTIAL | none | exit 0 | exit 0 |
| ABSENT | any | exit 1 | exit 2, or 6 for a HIGH |

Only an exit 0 closes the ledger, so an approval of a part never closes a concern of the rest (#2777).
A PARTIAL round without a concern may approve because the Dropped record still holds the commit.
A scanner that joins a round codex has reviewed follows the PARTIAL rows even when it is ABSENT, since
codex saw the input.

## Dropped paths

A Dropped path stays out of the recorded version, so the next round sends it again. Accepting it is
offered only when no round can still send it. `roundBudgetLeft` (`scope.js`) decides that from the
rows of the current reentry and cycle: rounds remain when there is no row yet, when the last row
passed, or when fewer rounds ran than the cap on the last row. An extra-delta row, or old rows
without a cap, mean that none remain.

A round that sends a path removes it from the record. With nothing left to send, the record is also
cleared once the current version is the reviewed one: the plan draft equals its recorded version, the
code review finds an empty diff, or the staged version of every Dropped test equals its recorded one.
Only the loop and the input assembly clear it; `review-baseline scope` just reads.

## Working-tree rules

`bin/lib/review-baseline/worktree-entries.sh` is the one owner of the working-tree rules, shared by
the security-code input (codex and fallback), the `unchanged` judgement and the confirm target:

- A credential-shaped path, an untracked symlink and an untracked nested repository are named only.
- A change is a difference between the current version and the recorded one, never between the
  record and what was last sent.
- Untracked content counts only under a trusted base state.
- A reviewed path that became untracked and ignored is shown once as deleted; its content is not sent.
- Merge-incoming paths ([below](#merge-incoming-paths)) are left out, and recorded at their current
  version so a later round does not send them.

test-review reviews index blobs, so `bin/lib/test-review-input/index-record.js` applies the same
change and merge-incoming rules to the index. The review-scope manifest of the commit gate and the
test-review selection leaves the same paths out.

### Merge-incoming paths

A merge, a rebase and a fast-forward all bring in changes of main that this branch did not make.
Sending them for review costs a round and blocks the commit gate for work already reviewed elsewhere.
`detectIncomingSince` in `hooks/lib/merge-incoming.js` is the one owner of the decision, for the test,
code and security reviews and the commit gate. It compares with one version of main: `MERGE_HEAD` while a merge from
origin's default branch is in progress, otherwise the merge base of HEAD and that branch. A path is
left out only when all three hold:

- Main changed it since the merge base of the recorded head and that version.
- The index holds main's version, and so does HEAD unless that version is `MERGE_HEAD`. A staged
  change made after main came in stays in review, even one that restores main's version.
- No commit of this branch touched it. A merge commit touches only the paths whose result differs from
  every parent.

The commits of this branch are the ones main does not reach, plus the ones made in this worktree after
the recorded head and since pushed to main. Only the HEAD reflog can tell the latter from main's own
(`hooks/lib/merge-incoming/own-commits.js`), so the reflog must run unbroken from the recorded head to
HEAD. An operation it does not recognise counts as this branch's. The name of the current branch plays
no part, so the default branch and a detached HEAD follow the same rules.

When the origin of a change cannot be told, nothing is left out: a wrong exclusion lets an unreviewed
change through, while a missing one costs only an extra review. This covers a git failure, no single
merge base, a missing, incomplete or reftable reflog, and no default ref of origin (a local branch
does not replace it). A default-branch commit made in the same worktree and then merged is also
reviewed, since the reflog shows it as made here.

A recorded head that a rebase left outside HEAD's history still serves as the base of the comparison
while its commit can be read, so reviewed tests stay reviewed after a rebase. Only an unreadable
recorded head makes the commit gate ask for a full review (`recorded-head-unreadable`).

## Failures

Every failure is `BaselineError` with a kind; the CLI and the loop exit 11 (`BASELINE_FAILED`).

- `read` — the record cannot be read (a missing object, an unparsable commit or tree), or the round
  that recorded the version has no row (a failed append, a gap taken with `accept-gap`). Retrying
  cannot help; discard the record with a downstream reset (re-run `/workflow-init`).
- `write` — the record could not be written, or the ref moved under `update-ref`. Remove the cause
  and re-run. The loop reports a missing sent record the same way, with the step to redo.
- `repo` — no repository resolves; the record is treated as absent where that is safe
  (`confirm-target`).

An input over the limit is exit 12 (`OVER_LIMIT`): nothing is sent, no round is used, and the paths
are recorded as Dropped. The exit applicability judge and the commit gate read the Dropped record
(`accept-sentinel-gate.md`).

## Consumers

- `bin/run-codex-review-loop` (`bin/lib/codex-review-loop/baseline-pass.sh`) — scope, render, record.
- `bin/review-code-codex` — the ref-kind input: paths changed since the recorded tree; with
  `--group-inputs-out` it writes the file groups and their diffs for the fallback and starts no codex.
- `bin/assemble-test-review-input.js` — the review_tests input.
- `bin/lib/concern-ledger/confirm-fixed.sh` — `confirm-target`: the confirm target is the change
  since the reviewed version when one is recorded; a read failure stops it (no fall-back to the full
  target).
- `hooks/workflow-gate/review-delta-checker.js`, `hooks/workflow-state/reentry/exit-applicability.js`
  — read the round record and the Dropped record only, never the loop.

How the reviewer reads what the input leaves out:
[codex-reviewer-reading.md](codex-reviewer-reading.md). How a large change is split over several codex
runs: [review-groups.md](review-groups.md).
