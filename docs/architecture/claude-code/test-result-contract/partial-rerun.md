# Partial re-run of `run_tests` (#2803, #3115)

A partial run repeats only some tests, so its result says nothing about the others.
The hook therefore keeps every run since the last full run and derives from all of them what is still open.
`run_tests` completes only when nothing is open. Changing code between two runs closes nothing by itself: only a result, a confirmed deletion or an accept does.

Result lines, counts and `run_outcome`: [test-result-contract.md](../test-result-contract.md).

## State fields

| `run_tests` field | Content |
|---|---|
| `run_parts` | the runs since the last full run, one element per run, and at most one [unrun element](#tests-not-run-yet) |
| `run_parts_open` | the open factors: kind, `seq` of the run they came from, path when known; absent when none |
| `failing_tests`, `failing_test_exits`, `hit_count`, `hit_summary`, `unrunnable_count` | the merged values of what is open, not those of the latest run alone; an UNRUNNABLE accept that completes the step keeps `unrunnable_count` |
| `unrunnable_tests` | `{path, missing}` of each open UNRUNNABLE test that has a path |
| `failure_accepts` | the accept records ([below](#accept-records)) |

`failure_accepts`, `run_parts_open` and `unrunnable_tests` outlive a run, unlike the per-run fields (`RUN_TOMBSTONES` in `hooks/workflow-run-tests/record-run.js`).

A run element of `run_parts` also records what the run proves. An element written before #3115 lacks these keys and reads as the third column:

| Key | Meaning | Without it |
|---|---|---|
| `passed` | tests proven to have passed: the selection minus the failed, skipped and UNRUNNABLE ones; `null` unless all three lists match the counts | proves no pass |
| `unrunnable_tests` | `{path, missing}` per test; `null` when the list disagrees with the count | paths unknown |
| `enumerated` | every failure of the run has a path | false |
| `green` | the run alone was green with exit 0 | false |
| `absent` | open or accepted tests whose file was confirmed gone (`ENOENT` under an existing root) | none |
| `root` | the directory the test paths are relative to | unknown |

`input_version` is recorded and never judged.

### Tests not run yet

One dispatch takes a limited number of tests and command-line characters, so the `/run-tests` driver runs a larger selection as several partial runs.
The first green one would complete `run_tests`, so the driver records the whole selection as not run yet before it dispatches anything (`recordUnrun` in `hooks/workflow-run-tests/record-run.js`).

The record is one element `{kind: "unrun", id, seq, root, tests}`. It is no run: it is not replayed, and no accept reaches it.

- `tests` holds only the tests still open; the element is removed with its last test.
- `id` is new on every write, so the driver notices when another selection or a reset took its record away.
- A new selection replaces the record. A re-run of named tests adds to it, and only when it is itself split.
- A selection that one dispatch holds writes no record, unless it replaces an open one.
- The write changes neither the outcome nor the baseline classification of a pending `run_tests`; a complete one is reopened.

## Selection

The selection comes from the run's own evidence: the `test_args` of the dispatch payload, or the arguments of the trigger command.
It is trusted only when executed plus UNRUNNABLE equals its size and every failing path is inside it; otherwise it is `unknown`.

Leading options are read as `tests/run-all.sh` reads them (`RUN_ALL_OPTIONS` in `hooks/workflow-run-tests/run-parts.js`):

- `--lanes` is ignored, and `--all` is a full run.
- `--deadline`, `--print-plan`, an unknown option or a directory argument make the selection `unknown`.

Both routes deliver the skipped and UNRUNNABLE tests by path (`hooks/lib/test-result-lists.js`): from the result lines on stdout, or as the optional `skipped_tests` / `unrunnable_tests` of the worker outcome.
A test may print `SKIP: <reason>` itself, so a `SKIP:` line counts as the runner's when a case line of the same file follows it.
An outcome without them proves no pass when the run skipped something.

## What closes a factor

A full run drops everything before it and starts from its own factors.
A partial run adds its own factors and closes earlier ones as follows (`hooks/workflow-run-tests/part-merge.js`):

| Factor | Closed by |
|---|---|
| failure | the test passes, its file is gone, or an accept |
| HIT that names a test | a run without any HIT in which that test passed or failed |
| UNRUNNABLE test | a run without any UNRUNNABLE in which it passed or failed, its file is gone, or an accept |
| UNRUNNABLE without a path | the same, for the selection of the run that reported it without the files that are gone; an accept only while that run is the latest |
| `unknown` selection, all failures named | a green partial run that starts with no failure left |
| `unknown` selection, failures not all named; HIT that names no test; `truncated` | a full run or a reset |
| `unrun` (a test not run yet) | a run that proves its selection and has the test in it, whatever the result; its file is gone; never an accept |

- For a factor an earlier result left, a skipped test never counts as run: a skip does not show that the bad result is gone.
- Only the unrun factor closes on a skip: it asks whether a proven run has dealt with the test, and otherwise a test that this host always skips would hold the step open with no exit.
- The run that closes the last failure does not close an `unknown` selection; the next green one does.
- A late run (ingested after a newer dispatch, or dispatched before a settlement) only adds factors. It closes nothing and rebuilds nothing, even when it is a full run.
- When a late run adds nothing that is not accepted already, only its part is recorded; the status and the accepts stay.
- When the merge itself fails, the earlier factors stay and `run_tests` is held open.

The exit of each factor is worded once, in `hooks/workflow-run-tests/open-factors.js`. The demotion message, `bin/run-tests-baseline`, the accept and `rerun-list` all print it.

**Completion** also needs what a single run needs: exit 0, a green contract, no unsettled dispatch, and `write_tests` complete or skipped.
One exception exists: a run whose only gap is UNRUNNABLE tests, all named and all covered by an accept in force, completes the step again (exit 0 or 77).

## Window

`run_parts` keeps at most 50 runs (`MAX_PARTS`). The unrun element is not counted, never folded and never marked.
Over that, the oldest run whose removal leaves the open factors unchanged is folded.
When there is none, the oldest run is dropped and the newest one is marked `truncated`, because the dropped results can no longer be seen.

The comparison ignores accepts, so a failure that only an accept closes keeps its run: should the accept become unreadable, the failure is still there to reopen.

## Accept records

An accept is a record per test, not per run, so a run of other tests does not void it.
Each record in `failure_accepts` holds:

- `kind`: `proof`, `auto`, `block` or `unrunnable`; `state`: `valid` or `recheck`.
- For a failure: the path and what was accepted, namely class, detail, exit code, new failure lines, diff scope and digest.
- For an UNRUNNABLE test: the path and one missing runtime.
- `at_part`: the `seq` of the last run the accept reaches. A failure seen after it is open again.
- `reason` (the user's) and `note`.

A `block` record, and an `auto` one the commit gate re-computes, is malformed without its diff scope and digest.
One malformed record makes the whole list unreadable. An unreadable list accepts nothing, so the failures reopen.

### When a new run is recorded

The first matching row applies:

| Accept of | The run shows | The accept |
|---|---|---|
| failure | the test failed again | waits in `recheck` |
| failure | the test passed, its file is gone, or a full run | is removed |
| failure | anything else (skipped, UNRUNNABLE, not selected, unproven) | stays |
| UNRUNNABLE | the same test lacks the same runtime, in a full run too | stays and moves to this run |
| UNRUNNABLE | the same test lacks something else | is removed |
| UNRUNNABLE | the shortage closed, or a full run | is removed |
| UNRUNNABLE | anything else | stays |

A late run only moves the accept of a test it saw fail to `recheck`.

### Carrying an accept to the same failure

`bin/run-tests-baseline` classifies a failure whose accept is in `recheck` and compares the result with the record: class, detail, exit code, diff scope, digest and new failure lines (`bin/workflow/lib/run-tests-baseline-evidence/accept-carry.js`).
When all six are equal, the accept is valid again without asking the user.
When one differs, the accept is removed and the failure is judged as a new one.
A digest that could not be computed equals nothing.

### Accepted, still pending

An accept settles only its own tests.
When something else is open, the accept is recorded and `run_tests` stays pending:

- `bin/run-tests-baseline` exits 1 and prints one `BASELINE_REMAINING: <factor>: <exit>` line per factor on stderr. Without such a line, exit 1 means the failures themselves are not accepted. The `baseline` point of `skills/run-tests/scripts/run-tests-driver.js` does not read stderr: for exit 1 it prints the steps of both cases, each conditional on these lines.
- `RUN_TESTS_UNRUNNABLE_ACCEPTED` names the remaining factors and their exits in its message.

### States written before #3115

A completed `run_tests` that holds its accept in the per-run fields is converted when the next run is recorded.
The older form has no path for an UNRUNNABLE test, so that accept covers only the runs it was given for: those that share the `input_version` of the last one.
A classification that never completed the step is not converted.

## `rerun-list`

`bin/workflow/run-tests-baseline-evidence rerun-list --session <sid>` prints the paths to pass as `test_args`:

| Exit | Meaning |
|---|---|
| 0 | the open failed, UNRUNNABLE and HIT tests and those not run yet, whose file exists, one path per line; empty when nothing is open |
| 3 | the state cannot be read |
| 9 | a factor is left that only a full run or a reset closes, or the file of a HIT is gone |
| 11 | no open test is left to re-run: run any existing test, at least one, in `test_args` |

Exit 11 is separate from an empty list because an empty `test_args` is a full run.

The test id in a `worktree-change <id> tree=` hit line is rewritten to its repo-relative path before the line is length-bounded (#2662), so a re-run of that test matches the hit.

## Reset

`echo "<<WORKFLOW_RESET_FROM_run_tests: {reason}>>"` clears `run_tests`, the accepts and `run_parts` included.
It deletes the record of every known failure, so it needs the user's approval; a full run closes the same factors without losing them.

## Foreign worktree changes

A run-all HIT that is not this session's change is not a HIT.
A change to the shared `$common/config`, or to the head of a tree other than the run's own checkout (a main worktree fast-forward), is printed as a `worktree-change (foreign, not a hit)` line and not counted.
`config.worktree` of the own checkout still counts.
The base run uses the same library, so both sides treat it alike.
