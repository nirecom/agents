# Test Result Contract

Every test language reports its result the same way, so `tests/run-all.sh`, `bin/run-tests-baseline`, `bin/mutation-probe.sh` and the `/run-tests` workflow read one vocabulary instead of one per runner (#2501).
Before #2501 each runner spoke its own dialect: Pester's exit code was a failure count (256 failures read as a pass), a missing runtime read as SKIP and so as success, a hung Pester or pytest file differed between GNU `timeout` (124) and the perl fallback (142), and only bash tests said which case failed.

The contract has three layers, each with one owner:

| Layer | Owner | Answers |
|---|---|---|
| Unit state | `bin/lib/run-all-classify.sh` (`rac_classify`) | What happened to one test file (PASS / FAIL / SKIP / UNRUNNABLE / TIMEOUT / UNSUPPORTED) |
| Case records | language wrappers, `tests/lib/harness.sh` | What happened to each case inside it (`cases.tsv`) |
| Report | `bin/lib/run-all-report.sh` (test debt ledger pins: `bin/lib/run-all-pin.sh`) | The lines a reader parses (file-level, case-level, `Results:`, `RUN_CONTRACT:`) |

How a test is launched (registry `launch` block, placeholders, wrappers): [test-language-registry.md](test-language-registry.md) §Launch.
Scheduling, lanes and the deadline: [test-runner-parallelism.md](test-runner-parallelism.md).

## Unit states and exit codes

A test file (or a language wrapper standing in for its runner) exits with one of these codes; `rac_classify` turns the code into a state, in this order:

| Exit code | Condition | State | Counted as |
|---|---|---|---|
| 78 | not launched (no supported entry, no suite root) | UNSUPPORTED | nothing |
| 79 | result dir holds an `unrunnable` marker whose whole content is exactly one valid label | UNRUNNABLE | `UNRUNNABLE`, not `EXECUTED` |
| 79 | no marker, or a marker that is not a valid label | FAIL | `FAIL` |
| any | result dir holds `prepare-failed`: `launch.prepare` failed, so the command never ran (a 0 / 77 becomes 1) | FAIL | `FAIL` |
| any | result dir holds `timed-out`, written only by `timed_exec` when its own timer fired (the rc is not read) | TIMEOUT (rc normalized to 124) | `TIMEOUT`, inside `FAIL` |
| 2 | not launched: the launcher's own setup failed (launcher libraries missing, unreadable registry table, no temporary result dir) | FAIL | `FAIL` |
| 0, 77 | `cases.tsv` holds a resolved FAIL record, or an XPASS record the bash harness resolved (its seq has an `OPEN` line; `tests/lib/xfail.sh` counts XPASS as a failure, and the harness never forces a non-zero exit). A wrapper's XPASS (pytest, non-strict) stays a pass | FAIL (rc 1) | `FAIL` |
| 0 | `cases.tsv` holds resolved records other than `OPEN`, and all are SKIP (an `UNOBSERVED` record keeps it PASS) | SKIP (rc 77) | `SKIP` |
| 0 | otherwise | PASS | `PASS` |
| 77 | otherwise | SKIP | `SKIP` |
| other | — | FAIL | `FAIL` |

A **file result** is the triple (verdict, termination, duration) the duration ledger records per test file (#2932); `run_all_dur_file_result` in `bin/lib/run-all-durations.sh` maps the unit state by this table:

| Unit state | Verdict | Termination |
|---|---|---|
| PASS / FAIL / SKIP | same name | `completed` |
| TIMEOUT | `-` | `timeout` |
| UNRUNNABLE | `-` | `unrunnable` |
| UNSUPPORTED | `-` | `unsupported` |
| anything else | `?` | `?` |

How `runContract.hits` enters this triple is decided in #2727.

- **Valid label**: depends on who could have written the marker. Before the launch (the launcher's own marker): the entry's `launch.requires` (`pwsh`, `uv`, `node`), or the executable its `launch.prepare` or `launch.command` starts with. After the launch (a wrapper's marker): only the entry's minimum-version label `<runtime>>=<version>` (`Pester>=5.0`, `pytest>=7.0`, `node>=20.0`). Test code runs only after the launch and a wrapper hides the result directory from it, so a test cannot turn its failure into "runtime missing" — a bash test that writes `bash` and exits 79 stays a FAIL.
- **Effective timeout**: the smaller of the entry's `launch.timeoutSeconds` and a positive-integer `RUN_ALL_TIMEOUT_SECONDS`; either alone when the other is absent (`rac_effective_timeout`). Empty means no per-file kill. Without the `timed-out` marker, 124 / 137 / 142 / 143 are an ordinary FAIL — a test that exits 124 by itself is not a TIMEOUT, whatever the elapsed time.
- `bash` has `timeoutSeconds: null`: in a normal run a single hung bash test is stopped only by the suite `--deadline` (a per-test bash limit is deferred, #2557); only a caller that sets `RUN_ALL_TIMEOUT_SECONDS`, such as `bin/run-tests-baseline`, gives it a file-level limit.
- The launcher writes the `unrunnable` marker itself when `launch.requires`, or the executable `launch.prepare` or `launch.command` starts with, is not on PATH (out line `UNRUNNABLE: missing <tool>`); a language wrapper writes it when the runtime is absent or below `launch.minVersion`. A runtime that is installed at a sufficient version but fails to import (a broken package or dependency) is a FAIL, not UNRUNNABLE.
- pytest availability through uv is ensured at install time (the agents installers pre-fetch pytest into uv's cache), so a uv that still cannot supply it is the test's own FAIL: the pytest wrapper writes the marker only for a version below the minimum, and any `import pytest` failure, absent package included, exits 1 with no marker.

Exit codes of the language wrappers (`bin/lib/test-wrappers/`), independent of the runner's own convention:

| Exit | Meaning |
|---|---|
| 0 | at least one case passed, none failed |
| 1 | any failure (any count — Pester's failure-count exit is never passed through) |
| 77 | no case ran, or every case was skipped |
| 79 | runtime absent (Pester) or below the minimum version, with the `unrunnable` marker |

A bash test keeps the harness convention (0 / 77 / other); `exit 79` from a bash test is always a FAIL — its entry has no minimum-version label, so no marker it writes is valid.

## Result directory and case records

The launcher gives each launched file a result directory and passes it to the child only, as `RUN_ALL_RESULT_DIR` (native path form) and `RUN_ALL_RESULT_OWNER` (the script path as launched: a relative path starting with `-` gains a `./` prefix).
The consumer of the variables (a wrapper, or `tests/lib/harness.sh`) reads them and removes both before any test code runs, so a nested `tests/run-all.sh` or a child script never writes into its parent's directory.
`harness.sh` writes only when `RUN_ALL_RESULT_OWNER` equals its own `$0`.

| File | Writer | Content |
|---|---|---|
| `cases.tsv` | wrapper or harness | one record per case |
| `unrunnable` | launcher or wrapper | one label line |
| `prepare-failed` | launcher, when `launch.prepare` fails (a failed prepare, of a file or a suite unit, also sets `RUN_ALL_EXEC_LAUNCHED=0`) | empty |
| `timed-out` | `timed_exec`, only when its timer fired | empty |
| `testResults.xml` | Pester wrapper | NUnit XML for CI (#2483) |

`tests/run-all.sh` uses `<workdir>/<i>.res/`; a caller passing no directory gets a temporary one that is removed after classification.

A `cases.tsv` record is `<seq>\t<STATE>\t<case>\t<target>`; tabs and newlines inside a field become spaces.

| State | Source |
|---|---|
| `PASS`, `FAIL`, `SKIP` | all languages |
| `XFAIL`, `XPASS` | bash (`tests/lib/xfail.sh`), pytest (`wasxfail`) |
| `OPEN`, `UNOBSERVED` | bash harness only: a case begun but never ended, or ended with no assertion |

How each language fills it:

- **bash**: `case_begin` writes an `OPEN` record and snapshots the counters; `case_end` (or the next `case_begin`) resolves it by priority FAIL, XPASS, XFAIL, PASS, SKIP, else UNOBSERVED. `fail` inside an open case writes its FAIL record at once, so a file that exits 0 or 77 before `case_end` still reports the failure.
- **Pester**: `Passed`→PASS, `Failed`→FAIL, `Skipped`/`Inconclusive`→SKIP, `NotRun` omitted; a failed container or block adds a synthetic `(container)` FAIL. `exit 77` inside an `It` or `BeforeAll` is a failure; skip with `-Skip` or `Set-ItResult -Skipped`.
- **pytest**: call, setup, teardown and collection reports, one seq per test, so a teardown failure after a passing call replaces that test's PASS with FAIL; pytest's "no tests collected" (5) is 77 only when pytest itself ended the session with that status and wrote no record — a test that exits the process with 5 leaves no such proof and is a FAIL.
- **node**: every `.js` file runs exactly once, without `--test`, preloaded with `node-guard.cjs` and with `node-reporter.mjs` writing to a scratch directory the wrapper owns (nested names joined with ` > `, skip/todo → SKIP (a failing todo too, as node exits 0 for it), suites and the file-level event omitted). Which exit table applies is read from what the run did, never from the source text: a run that loaded `node:test` by any route (the guard's marker, from `process.moduleLoadList`) or left a record is a node:test run — well-formed records are copied into `cases.tsv` (one malformed record fails the file), all-skipped or no test is 77, and a nonzero exit with no FAIL record adds a synthetic `(file)` FAIL. Any other run is a plain script: no case records, exit 0 / 77 kept, anything else 1. A literal import in code that never runs therefore leaves the file a plain script.

### fail-details.tsv (#2956)

`cases.tsv` carries no failure text, so each language writer adds `fail-details.tsv` to the result directory: one record `<seq>\t<case>\t<text>` per failure call, in call order. `<seq>` and `<case>` match the `cases.tsv` record; a failure outside any case is seq `0`, case `-`. The writers are the bash harness (`fail`), pytest, node and Pester, and all fold `<text>` by one rule, pinned by the fixture `tests/fixtures/fail-detail-fold.tsv`:

- CRLF and lone CR become LF; trailing spaces and tabs of each line are removed; trailing blank lines are removed; leading whitespace is kept.
- `\` becomes `\\`, a tab becomes `\t`, a newline becomes `\n`, so the record stays one line.
- Text longer than 8192 characters after folding is cut there and ends with `\n[cut]`.

For the bash harness `<text>` is what `fail` prints after `FAIL: ` — `$1` for a one-argument call, `$1 — $2` for a two-argument call — so the `fail` name is part of the line. A case still `OPEN` at the end (cut off by an abnormal exit, with no `fail` call) counts in the comparison as an empty failure line of that case; it is never listed as seen.

The comparison unit of `bin/run-tests-baseline` is this folded text, compared as a multiset per case: two failures of one case with the same text are two lines, so one more on the branch than on the base is a new line, and a branch line absent from the base makes the case `new-case-failure-on-branch`.

Before the comparison, each line is normalized so that environment-dependent text does not tell the same failure apart: temp paths, the user's home, the repository root and `mktemp` directory names collapse to placeholders, at any escape depth and wherever they sit in the line (line start, after an escaped newline or tab, inside a quoted path). Base and branch lines go through the same rules, so a failure that differs only by where it ran is the same failure. The rules favour matching over precision: an all-lowercase `mktemp` name is kept as is, which at most misses a match and fails closed; a newline followed by a segment starting with `n` or `t` can be misread as a path separator, which in that rare case can fold two different lines into one and hide a real difference (an accepted tradeoff).

Two markers let a test report a large or unstable set compactly: `[count=N]` and `[list total=M: a | b]` (`\`, `|` and `]` inside an item are backslash-escaped). A branch line that differs from the base line only by marks that went down is the same failure: each count is at most the base's, and each list holds all its M items on both sides and is a sub-multiset of the base's. A list with fewer items than M, or a line ending in the fold's `\n[cut]`, is not comparable and counts as a new line (fail-closed). A line pair without any marker is compared as plain text.

## Report lines

`rar_unit` prints, per unit in submission order, one file-level result line and then its case-level result lines.

| Line | When |
|---|---|
| `PASS: <file>` / `SKIP: <file>` | unit PASS / SKIP |
| `FAIL: <file> (exit <rc>)` | unit FAIL; the SSOT for `hooks/workflow-run-tests/failing-list.js` |
| `FAIL: <file> (exit 124)` + `TIMEOUT: <file> (<N>s)` | unit TIMEOUT |
| `UNRUNNABLE: <file> (missing: <label>)` | unit UNRUNNABLE; no case lines, launcher note dropped |
| `UNSUPPORTED: <file> (language: <id>; not run)` | not launched; listed again at the end |
| `XFAIL: <file> (exit <rc>)` | unit FAIL that the test debt ledger pins (below); never a `FAIL:` line |
| `PASS: <file>` + `XPASS: <file> (test-debt-ledger)` | unit PASS whose `(file)` row the ledger pins |
| `<STATE> <file>::<case> target=<target>` | case-level result line, one per resolved record |
| `XPASS: <file>::<case> (test-debt-ledger)` | after the `PASS` case line of a case the ledger pins |

Case-level rules:

- Only `PASS FAIL SKIP XFAIL XPASS` are printed. `OPEN` becomes `FAIL` when the unit failed or timed out, and is dropped otherwise; `UNOBSERVED` is dropped.
- A unit with no records prints one `<STATE> <file>::(file) target=<file>` line; a FAIL unit with no FAIL record adds a `(file)` FAIL line, so a failed file always names at least one failing case.
- `failing-list.js` reads only file-level `FAIL:` lines; its pattern never matches a case-level, `TIMEOUT:` or `UNRUNNABLE:` line.

The tail (`rar_tail`):

```
UNSUPPORTED: <file> (language: <id>; not run)
Missing runtimes: Pester>=5.0 (2 files), pwsh (1 file)
HIT: <detail>
Results: PASS=p  FAIL=f  SKIP=s  UNRUNNABLE=u  TIMEOUT=t  HITS=h  XFAIL=x  XPASS=y
RUN_CONTRACT: PASS=p FAIL=f SKIP=s EXECUTED=p+f+s UNRUNNABLE=u TIMEOUT=t HITS=h
```

`Missing runtimes:` appears only when `UNRUNNABLE > 0`; a unit a late hit turned into a FAIL leaves it.
`HIT:` lines and ` HITS=h` appear only when `h > 0`: guard, decoy or worktree-change hits no test could be named for ([test-command-guard.md](test-command-guard.md) "Install points and the hit report"). Absent `HITS=` and `HITS=0` mean the same. A run with `HITS > 0` exits 1 and never completes `run_tests`; `bin/run-tests-baseline` refuses to classify it (exit 6, `BASELINE_HITS: count=N` then the `HIT:` lines). `TIMEOUT` is a subset of `FAIL`; `UNRUNNABLE` is outside `EXECUTED`. `tests/run-all.sh` exits 1 when `FAIL > 0` or `HITS > 0`, and 77 when nothing passed (`PASS` here counts XFAIL units too); an UNRUNNABLE-only run exits 0, and the readers below are what keep it from counting as green.
`  XFAIL=x` and `  XPASS=y` appear only when non-zero, like `  HITS=h`, so a run with no ledger pins prints what it always printed. `p` is the PASS units plus the XFAIL units (an XPASS unit is already among the PASS units), so `RUN_CONTRACT:` keeps its schema and `hooks/lib/run-contract.js` reads a pinned run unchanged.

## Pins from the test debt ledger

The test debt ledger (`tests/test-debt-ledger.tsv`, format owned by `bin/lib/test-debt-ledger.js`; written by the test debt audit, [test-debt-audit.md](test-debt-audit.md)) lists known failures per test compute node. Its `xfail` rows with state `pinned` let a run report such a failure as `XFAIL` instead of `FAIL`, so one known failure does not hold every session's `run_tests` open.

**Loading**: `tests/run-all.sh` calls `rar_pin_load <ledger> <node>` before any unit is reported; the ledger is `RUN_ALL_TEST_DEBT_LEDGER`, else `tests/test-debt-ledger.tsv`, and the node is `RUN_ALL_TEST_COMPUTE_NODE` (the tag the test abstract node sets, [test-abstract-node.md](test-abstract-node.md)), else `local`. `RUN_ALL_PIN_BASE` picks which ledger is read, and `rar_pin_load` unsets it at once so a nested run or a test never inherits it:

| `RUN_ALL_PIN_BASE` | Ledger read |
|---|---|
| unset (a direct `tests/run-all.sh`) | the working-tree file |
| a commit id (the `/run-tests` worker passes the merge base) | the file as committed at that commit (`git show <base>:./<name>`); none there pins nothing. A row the branch adds therefore pins nothing before it is merged |
| `none` (the worker found no merge base) | nothing; stderr `no merge base; no ledger pins applied` |
| empty, or not hex | nothing; stderr `RUN_ALL_PIN_BASE is not a commit id` |

A header-only ledger (what a repo ships) pins nothing and needs no `node`; a malformed ledger, or no `node` on PATH, warns on stderr and pins nothing. A key matches the path as run-all reports it, after leading `./` and the run's target root prefix (under `--all` or a no-argument run) are removed.

**Classification**: the pins act in the report layer, on the unit state `rac_classify` already settled, independently of the source xfail of `tests/lib/xfail.sh` (whose rules, XPASS counted as a failure included, are unchanged):

- A unit FAIL (never a TIMEOUT) becomes `XFAIL: <file> (exit N)`, counted in `XFAIL` and not in `FAIL`, when its `(file)` row is pinned, or when its cases cover it: all three of (1) `cases.tsv` holds at least one FAIL (or `OPEN`) case, (2) every such case is pinned, (3) `fail-details.tsv` holds no failure outside a case (seq `0`, case `-`).
- In that unit, a pinned FAIL case line reads `XFAIL <file>::<case> …`; a pinned case that passed adds an `XPASS:` case line.
- A PASS unit with a pinned `(file)` row adds `XPASS: <file> (test-debt-ledger)`. XPASS is never a failure here: it tells the test debt audit to drop the row.
- A late hit (`rar_hits`) names no case, so only a `(file)` pin covers it: an XFAIL unit with a `(file)` pin stays XFAIL, one pinned through its cases becomes `FAIL`, and any other unit becomes `XFAIL` with a `(file)` pin and `FAIL` without.

Because a pinned failure prints no `FAIL:` line, it never reaches `failing-list.js` or the baseline comparison. The baseline re-run (`runFile`) applies no pins.

## Neutralization of child output

A test's stdout and stderr are replayed before its own result lines, so a test printing a result-shaped line could forge one.
`rar_neutralize` (shell builtins, no fork per line) prefixes `[run-all:neutralized] ` to every child line that, after leading blanks, starts with `RUN_CONTRACT:`, `UNRUNNABLE:`, `TIMEOUT:`, `HIT:`, `XFAIL:`, `XPASS:`, `Missing runtimes:`, `Results:`, `FAIL: … (exit N)`, or `<STATE> <anything>::` for a case state (the file path may hold spaces).
Only lines printed by `rar_unit` / `rar_tail` reach readers unprefixed; readers anchor their patterns at line start.

## Readers and `run_outcome=unrunnable`

| Reader | Reads |
|---|---|
| `hooks/workflow-run-tests.js` | `RUN_CONTRACT:` through `hooks/lib/run-contract.js`, shared with the worker and the renderer. The 6-field line is shape `current`; a 4-field line from an older run-all is shape `legacy`, whose `UNRUNNABLE` / `TIMEOUT` read as null (never 0), so it never completes `run_tests` (demotion `contract-legacy-shape`: rebase onto main and re-run). Anything else after the fields, such as a cut-off `UNRUNNABLE=1 TIMEOUT=`, makes the line no contract; so does a count too long to be an exact integer. A contract is valid only in shape `current` with `UNRUNNABLE=0` |
| `hooks/workflow-run-tests/outcome.js` | trusted contract with `FAIL=0` and `UNRUNNABLE>0` → `run_outcome=unrunnable`; so does an attributed, unvetoed contract with `EXECUTED=0`, `FAIL=0` and `UNRUNNABLE>0`, on the direct route as on the worker route |
| `bin/worker-dispatch/workers/test-runner.js` | exit 0 with `UNRUNNABLE>0` → status `unrunnable`; the summary opens with `Missing test files: N; ` when N column-0 `UNRUNNABLE: <path> (missing: test file)` lines were printed (`hooks/lib/missing-test-files.js`), then the last `Missing runtimes:` line, so the renderer's length cap cuts the totals before the remedy; case PASS/SKIP/XFAIL lines are dropped from the log tail |
| `bin/run-tests-baseline` | launcher state: UNRUNNABLE at base → `undetermined` (`unrunnable-at-base`); launcher setup failure (rc 2, not launched) → `undetermined` (`exec-setup-failed`); FAIL 137/143 → ambiguous; other FAIL (124/142 included) → compared case by case with the branch (table 1 under "Baseline acceptance of failing tests"; the disposition of each result: "Baseline acceptance of failing tests"). The hook records the failing run's `unrunnable_count` beside `failing_tests`, and the baseline completes `run_tests` only when that count is exactly 0: a selected test that never ran is not covered by any classification |
| `bin/mutation-probe.sh` | `RUN_ALL_EXEC_STATE` SKIP / UNRUNNABLE / UNSUPPORTED → `NOT RUN:`, never a killed mutant |

Workflow effect of `unrunnable`:

- The `run_tests` step is not completed: demotion reason `contract-unrunnable` (checked before the worker-status veto) and the message "Selected tests marked UNRUNNABLE: N. Install the runtimes listed on the `Missing runtimes:` output line and run again. An `UNRUNNABLE: <path> (missing: test file)` line is a wrong test path and cannot be accepted: fix the path and run again. If a runtime cannot be installed, accept this run only this way: explain the reason to the user in CONV_LANG, then run as a standalone Bash call `echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable <reason>>>"` …" (the rest is `acceptSentinelHint`, `accept-sentinel-gate.md`).
- `/run-tests` (RNT-9) shows the `Missing runtimes:` line, asks the user to install the runtime, and never runs the baseline. Recovery is a rerun with `UNRUNNABLE=0`, or the accept below.
- A run with a missing test file (`UNRUNNABLE: <path> (missing: test file)`, or a worker summary opening with `Missing test files: N; `) is a wrong selection: fix the test path and re-run; the accept below refuses it.
- It is not a code defect: `unrunnable` is not a failing outcome for `write_code` resume or for the baseline evidence, so it triggers no fix cascade.

**Dispatch settlement** is the check, run on every Bash call, of whether every test-runner dispatch of the session is settled, taken in dispatch order (#3063, #3119). Each dispatch is in one of four states, derived from the files in the control dir:

| State | Files | Counts as unsettled |
|---|---|---|
| unsettled | `.dispatched`, no `.abandoned`, no `.ingested` | yes |
| settled, no outcome | `.abandoned`, no outcome file | no |
| settled, outcome not ingested | `.abandoned` and an outcome file, no `.ingested` | yes, until ingested |
| ingested | `.ingested` | no |

An unsettled dispatch leaves by one of two exits: its owner session is seen dead (the hook and the dispatcher write `.abandoned` themselves), or the user approves `echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: <stem> [<stem>...] {reason}>>"` (a `settings.json` ask rule; refused while an owner is alive or a trusted outcome waits). Neither exit completes `run_tests`.
Automatic settlement works only when the owner's death can be confirmed, so the approval route may turn out to be the main exit.
Only a grantable outcome may complete `run_tests`: not late (a newer dispatch is ingested), not settled, and dispatched after every settlement of the worker. A non-grantable green outcome is only marked ingested; any other non-grantable outcome is recorded as an add-only part (`late`), which adds failures and never clears them. A full run settles no other dispatch.
While any dispatch is unsettled, a stale `run_tests` result is demoted to `pending` (`dispatch-unsettled`), and the message names every unsettled stem and both exits. A pending failure record that came from an outcome file (`outcome_source` set, a failing `run_outcome` or a non-empty `failing_tests`) is kept instead, unless the control dir cannot be scanned: it can only block, never complete; only the call that ingested it reports the unsettled stems. A control dir that cannot be scanned counts as unsettled (stem `control-dir-scan-failed`).
Settlement runs under the session's workflow-state lock, so two hooks running at once cannot record an older green outcome over a newer red one; a lock timeout counts as unsettled in the same way. Right before each attempt to rename the state file into place, a writer checks the token in the lock file and writes nothing when it finds another one. A short window remains between that check and the rename: a lock reclaimed inside it can still be overwritten, as the lease is never renewed.
**`outcome_source`** is the `run_tests` state field holding the stem, `payload_sha256` and `outcome_sha256` of the worker outcome file the state was last written from; the baseline evidence checks it before accepting a failing baseline as pre-existing.

## Accepting UNRUNNABLE

When the runtime cannot be installed on this host, `echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable <reason>>>"` — a `permissions.ask` rule, so the user approves it in the ask dialog (`accept-sentinel-gate.md`) — completes `run_tests` without a green run, only for a run whose every UNRUNNABLE test lacks a runtime. It exists so a missing runtime cannot block a session forever; it is never silent. The same sentinel also accepts the block rows of a failing baseline ([below](#what-accepting-block-rows-means-3093)):

- `settings.json` lists it under `permissions.ask` (never `allow`), so the user confirms every use.
- For an UNRUNNABLE run, `hooks/workflow-mark/run-tests-accept-handler.js` accepts only a `run_tests` that is pending with `run_outcome=unrunnable`, `unrunnable_count>0` and no failed run — that is, a current-shape contract with `FAIL=0`. It reads the hook's annotations, never stdout. `unrunnable_missing_files` — the count of missing test files the hook records on a `contract-unrunnable` run (run-all: the column-0 lines; worker: the summary token) — of 1 or more is rejected with "fix the test path(s) and re-run"; a state without the key reads as 0. A completed step, `FAIL>0`, no contract, a legacy 4-field contract, or a reason the accept gate refuses (not `step=run_tests kind=run-tests-unrunnable[ over-limit] <reason>`) is rejected with the state unchanged, naming the form to re-issue.
- An accept records `completion_basis=unrunnable-accepted` and `unrunnable_accept_reason`, and keeps `unrunnable_count`, `unrunnable_runtimes`, `unrunnable_missing_files` and `run_outcome=unrunnable`.
- The Final Report (`bin/render-final-report.js`, under Merged PR) and the PR body (the `commit-push` worker's `prBody` appends it unless the template already holds it) each carry one line with the count, the missing runtimes and the reason, from `hooks/lib/run-tests-completion-note.js`.
- The next run of the hook clears `completion_basis`, `unrunnable_accept_reason` and `baseline_block_accept`, so an accept never outlives the run it accepted.

## Baseline acceptance of failing tests

`bin/run-tests-baseline` completes a failing `run_tests` when every failure is either proven pre-existing at the merge base or has a cause on a fixed allow-list. The #2517 blanket grant (a `permissions.ask` sentinel over any failure) stays withdrawn (#2688), because the CLI's mechanical verdict was what decided and no grant was ever refused. The one user grant left covers only block rows (#3093, below). What the machine cannot prove reaches a human at release through the `Unverified tests:` line.

- **Stages**, in order, each classifying only the tests the earlier ones left open: failing list, then a solo re-run on the branch (the budget minus a reserve kept for the base; result cached per input version in a `branch.v2` segment, so a re-run skips finished tests; a timeout the budget did not shorten is cached too, as `timeout-after-<N>s` with N = REQUESTED_TEST_TIMEOUT of the test file capped by its language's `launch.timeoutSeconds` — the effective value, as `rac_effective_timeout` applies it, #3015 / #3035 — and a row is a hit only while N >= the current effective value), then the rename source (a test renamed on the branch is looked up in the ledger and run at base under its old path), then the ledger, then the base run.
- **Case comparison (#2956)**: a test failing on both sides counts as pre-existing only when the branch shows no failure line the base did not (`bin/lib/run-tests-baseline-compare.sh` and `.js`). Table 1, first match wins:

  | Condition | Class | Detail |
  |---|---|---|
  | the branch solo run hit the root decoy: test file unchanged / changed or git cannot tell | `undetermined` / `new-case-failure-on-branch` | `root-decoy-hit-on-branch` / `case-records-missing-on-branch` |
  | the comparer failed | `undetermined` | `compare-failed` |
  | the test file changed since the base (or git cannot tell) | `file-verdict-preexisting` | `test-file-changed` |
  | no new line | `preexisting` | the base detail (`fails-at-base-exit-N`, `ledger-same-base`, `inherited-from-<b1>`) |
  | neither side wrote case records | `file-verdict-preexisting` | `no-case-records` |
  | records on one side only | `new-case-failure-on-branch` | `case-records-missing-on-branch` / `-at-base` |
  | new lines | `new-case-failure-on-branch` | `<base detail>-new-lines` |

  Table 2 (the branch solo run, `bin/lib/run-tests-baseline-branch.sh`): a pass is flaky / passes-alone; kill 137/143 is `undetermined` `ambiguous-exit-N`; a failure whose only hits are command guard hits claimed for it is that test's own failure (#2669) and is compared like any other; a root decoy hit, a worktree change or UNRUNNABLE leaves no branch records, so the base still runs and its own decoy / unrunnable / timeout row stands; a decoy hit (root decoy or worktree change) on the branch against a base failure of an unchanged test is `root-decoy-hit-on-branch` (Table 1), against a base pass it stays records missing; any other base result is `new-case-failure-on-branch` `case-records-missing-on-branch`; a FAIL with rc 124/142 is compared as an interrupted run, because a base case it never reached is not a fix (the base reads the same rc as the test's own failure: a case missing there can only add new lines on the branch side, never hide one); a timeout the budget did not shorten leaves no branch records and goes to the base: base pass is `broken`, a base timeout the budget did not shorten is `timeout-at-base` (no `-via-rename:` suffix even through a rename; the rename is told on stderr), a base failure is `case-records-missing-on-branch`; not run, a timeout the budget shortened, and a timeout under an explicit `--per-test-timeout` below the derived one are `budget-exhausted`, or `exceeds-budget` under the rule below; skip and unsupported compare as no branch records.

  Both tables are read from the decide table since #3071 ([run-tests-baseline-decide-shadow.md](run-tests-baseline-decide-shadow.md); `RUN_TESTS_BASELINE_DECIDE_LIVE=off` restores the old path). The merge base side reads the same facts the branch side does, with one change: a base FAIL whose only hits are command guard hits is that test's own failure and is compared by Table 1, as on the branch (recorded discrepancy 3; it was `root-decoy-hit-at-base`). Two merge base side readings stay outside decide as named exceptions, decided before it because they need an input decide does not have (recorded discrepancies 4 and 6): no launcher state in a wrapper language is `base-launcher-predates-result-conversion`, and an unknown launcher state `<X>` is `state-<X>-at-base`.
- **Non-converging range (#3015)**: a timeout is never recorded when the explicit `--per-test-timeout` is below the derived value, or when REQUESTED_TEST_TIMEOUT exceeds what the branch stage can apply (a test file measured above about 200 s); such a test, and one the budget left unrun, settles from its newest duration-ledger line (`rtb_timeout_settle_into`, #3047):
  - a `completed` measurement above the stage's whole budget per call (600 − 45 − reserve − 2: 403 s on the branch, 553 s at base; never the time left) is `exceeds-budget`, and stderr says `exceeds budget: <t> measured <M>s > <L>s per call`; no re-run could settle it. The newest `RTB_LEDGER_WINDOW_N` (default 3) `completed` measurements also count: a max above the limit is `exceeds-budget` even when the newest line is not (#3093). A row the change reaches (`inside`) is a block row; any other is auto-accepted. The `BASELINE:` line adds `ledger_n=<n> ledger_max=<s> limit=<s>`.
  - a newest line that is not `completed` (timeout, unrunnable, unsupported, legacy `?`), or no line, stays `budget-exhausted` (exit 8) with `budget-exhausted: <t> has no completed measurement (<why>)`: re-running the baseline cannot settle it, so /run-tests runs it to completion (or it is fixed if it hangs).
  - a `completed` measurement within the limit stays `budget-exhausted` and converges on re-run; an explicit value below the derived one, or a requested value above what the branch applies, keeps the `run-tests-baseline: timeout not recorded: <t> requested <R>s; <reason>` line (drop or raise the explicit value; shorten or split the test).
  - the helper reads only what `rtb_timeout_load_ledger` loaded at the call's start; the baseline never writes the duration ledger, so a line its own run appends counts from the next call.
- **Ledger v3**: a row is `v3 <sha> <host> <rel> <result> <fp|-> <epoch> <attr>`; a fail row's `<fp>` is the sha256 of its row file `v3.lines.<fp>` (the base's normalized failure lines), shared with the branch cache. A hit counts only when that file verifies and was not written by the current run; otherwise the base runs again. Inheritance from an earlier base needs the same comparison to say `preexisting`. A row's path is the one the base ran (the rename source for a renamed test). `und:timeout-at-base-after-<N>s` is reused only while N >= the current effective REQUESTED_TEST_TIMEOUT (read back as `timeout-at-base`) and is never inherited. Inheritance takes, per earlier base, only its newest reusable row (fail, pass or a cacheable `und:`) and offers that base only when the row is a `fail` (#3016). `fail-guard-only` (#3071) is a `fail` that only layer 3's guard-only reading (recorded discrepancy 3) made: `rtb_ledger_scan` reads it as `fail` while layer 3 is live and ignores it otherwise, so a kill switch on layer 3 does not reuse it. Two edges stand as is: an `und:root-decoy-hit-at-base` row written while layer 3 was off stays the newest cached result after it is on again (as rows written before #3071 do; ignoring it would re-run the base every time), and a classification taken from a `fail-guard-only` row in the ledger stage is not undone when the same run's base batch later fails.
- **Exit 5**: a merge base older than the current root names, or whose `tests/lib/harness.sh` writes no `fail-details.tsv`, gives no baseline: merge main (or rebase) and re-run. A branch with no own commits and its work staged cannot do either (a WIP commit waits on `run_tests`, git refuses a merge onto a staged index), so stderr adds the escape steps (#3025; `rtb_exit5_no_commit_steps` in `bin/run-tests-baseline` is their single source): stash, fast-forward to `origin/main`, apply the stash, re-record the merge base with `bin/workflow/record-merge-base-baseline`, re-run.
- **Cause allow-list**: `bin/workflow/lib/run-tests-baseline-evidence/disposition.js` is the single source; this document does not copy the table. It maps each classification to `proof` (pre-existing, or inherited from an earlier base), `auto` (a cause that is no evidence against the change: a timeout on the branch that passes alone, a branch run that hit the root decoy while the base failed the same unchanged test, or a base side that could not be run, such as a timeout, skip or unsupported language at base, or `exceeds-budget` outside the change), `rerun` (the classification did not finish: budget exhausted, worktree or setup failure, state moved) and `pending` (anything else: `broken`, a pass-alone with a non-timeout or unknown exit, a missing test at base, an unknown detail). Unknown details fall to `pending`. Unrunnable tests and hits keep their earlier refusals.
- **Diff scope (#3093, #3191)**: a row no case comparison can prove — `file-verdict-preexisting` with `no-case-records`, or `undetermined` with `base_observation=not-observed` (the same file names its exceptions) — is auto-accepted only when the change does not reach the test (`outside`; detail `<detail> (diff-outside)`). `bin/workflow/test-diff-scope` follows the files the test depends on, recursively from its `# Tests:` targets: overlap with the diff is `inside`, an analysis it cannot finish is `undeterminable` (a test that walks the whole repo root included, since the root is never listed as a dependency), otherwise `outside`.
- **Block rows (#3093)**: a `rerun` row, or a `pending` row that is unprovable as above, `exceeds-budget` inside the change, or `file-verdict-preexisting` with `test-file-changed`. When every `pending` row is a block row, `RUN_TESTS_UNRUNNABLE_ACCEPTED` completes the step with `completion_basis=baseline-block-accepted`, `run_outcome=pass` and `baseline_block_accept`. The commit gate (`hooks/workflow-gate/run-tests-approval-checker.js`, docs-only commits included) recomputes the scope and digest of the accepted rows, and of the auto rows that passed only as `outside`, against the current merge base; a difference refuses the commit until `/run-tests`, `bin/run-tests-baseline` and, for block rows, a new accept. `bin/workflow/run-tests-merge-notice` warns when a merge would cause that.
- **Aggregation**: one `pending` entry makes the CLI exit 1; otherwise one `rerun` entry makes it exit 8 (re-run the same command only, or `/run-tests` again when no failing list was recorded), or exit 10 when the run made no progress (below); otherwise it records.
- **Kept classification and no progress (#3088)**: an interval is one run_tests seq with one HEAD and one merge base. Within it, `failing` hands the previous record back as `PRIOR_KEY` / `PRIOR` lines (`prior.js`); the CLI resolves the merge base before the branch stage (`rtb_mb_resolve`, `bin/lib/run-tests-baseline-mergebase.sh`) and keeps the previous rows only when HEAD and that base are unchanged (`rtb_carry_apply`, `bin/lib/run-tests-baseline-carry.sh`; otherwise stderr says the prior classification was discarded). A kept row that did not ask for a re-run is carried as is: both stages skip it and the decide shadow logs it as `carried-from-previous-run`; a re-run row keeps only whether it was launched last time (`attempted`), and both stages launch the not-launched rows first, then the shortest measured. `attempted` is 1 only for a test that actually ran this time (not a budget skip or a setup failure). A re-run whose re-run requests did not shrink against the previous record of the same interval exits 10 with `NO_PROGRESS:` lines that name each row, its detail and `attempted`, and what settles it (for budget rows: `/run-tests` run to completion so the duration is measured, a `--per-test-timeout` at or under the branch limit so a hang is recorded as a timeout, or fixing or splitting the test). A merge base that could not be resolved on both runs of the same seq and HEAD is the same interval for this stop (`sameInterval`; carry still needs a resolved base), and its exit 10 points to confirming the base as in /run-tests RNT-1. A new /run-tests run starts a new interval, so it discards the kept rows. `--note <text>` stores one line (newlines removed, 200 characters at most) as `baseline_note`.
- **Recorded basis**: `completion_basis` is `baseline-preexisting` when every failure was proven, `baseline-auto-accepted` when at least one was auto-accepted, and the legacy `baseline-user-accepted` only in states written before #2688 (never written now). The CLI prints `RECORDED completion_basis=<basis>`; `record` is reachable only through the CLI, as before; the #2517 `accept` subcommand no longer exists, `baseline-block-accepted` is written only by the block accept above, and `baseline-unobserved-accepted` is legacy (never written now; the commit gate refuses it).
- **Disclosure**: the Final Report and the PR body carry one `Unverified tests:` line from `hooks/lib/run-tests-completion-note.js`: the count, the distinct causes and the note for `baseline-auto-accepted`; for `baseline-block-accepted` the count, the distinct details and the user's reason, marked as accepted with no base comparison, plus a second line for the classification's auto-accepted rows when there are any (the legacy `baseline-unobserved-accepted` still prints its own); and a fixed legacy line for `baseline-user-accepted`. The next run of the hook clears `baseline_note` and `failing_test_exits`. A record that saw new failure lines keeps them per path in `baseline_new_lines_seen`, which no later run clears; once `run_tests` completes, by any basis, each path adds a `- Baseline new failure lines:` line (200 characters at most).
- **Output**: each `BASELINE:` line ends ` new=<N> head=<json>` when the comparer found new lines (N counts them all; the head holds the first three, also written to the `new failure lines:` file named on stderr); `BASELINE_SUMMARY:` adds `file_verdict=` and `new_on_branch=`. The classification file has nine columns (the last two are `scope` and `scope_digest`; an older seven-column row reads as `undeterminable` / `-`, and each scoped row also prints `BASELINE-SCOPE: <path> <outside|inside|undeterminable> <reason>`): path, class, detail, new-line count, head JSON, `base_observation` (#3072): `observed` (the base ran to completion), `not-observed` (the base ran but did not complete), `not-run` (the base was not run), or `unknown` (the batch that reads the base result failed or was skipped), and `attempted` (`0`/`1`, #3088).

### What accepting block rows means (#3093)

- **Scope**: the baseline reruns only the tests that failed on the branch, at the merge base (the commit where the branch left main, or the sha the user recorded; never the latest main). Whether the branch broke a test is judged by that rerun.
- **Why it exists**: for some failing tests the rerun cannot clear the change — no comparable result, on a test the change reaches or may reach. The user may let these through.
- **What accepting does**: it records that those failures were not checked against the base and accepts them as is. It does not claim they are harmless, and it never covers a test that passed at the base or whose failure lines differ from the base's (`new-case-failure-on-branch`): that is a regression to fix. A `rerun` row is a block row too: re-running comes first, but a row that keeps failing the same way (a base worktree that cannot be created, a setup that cannot run) has no other way out.
- **Reach**: the accept is bound to the listed tests and to the diff that reaches them, not to the HEAD; it stays in the PR body as an `Unverified tests:` line.
- Like the other `*_ACCEPTED` sentinels, the ask dialog shows only the command with its reason; this section is the reference for what agreeing means.

### Partial re-run (#2803)

- A run-all HIT that is not this session's change is not a HIT: a change to the shared `$common/config`, or to the head of a tree other than the run's own checkout (a main worktree fast-forward), is printed as a `worktree-change (foreign, not a hit)` line and not counted. `config.worktree` of the own checkout still counts. The same library serves the base run, so both sides treat it alike.
- `run-tests-baseline-evidence rerun-list --session <sid>` prints the failed tests of the latest run plus the tests named by HIT lines, one path per line; exit 9 means a HIT names no test and only a full re-run is safe. `/run-tests` passes the list as `test_args`. The test id in a `worktree-change <id> tree=` hit line is rewritten to its repo-relative path before the line is length-bounded (#2662), so a passing re-run of that test matches and clears the hit.
- The hook merges each run's result with the earlier ones (`run_parts`) so a partial run does not discard the rest. The selection is taken from the run's own evidence (the dispatch payload's `test_args`, or the trigger command's arguments) and trusted only when the executed-plus-unrunnable count matches it and the failing paths are inside it; otherwise it is `unknown`. Leading options are read as `tests/run-all.sh` reads them (`RUN_ALL_OPTIONS` in `hooks/workflow-run-tests/run-parts.js`): `--lanes` is ignored and `--all` is full, while `--deadline`, `--print-plan`, an unknown option or a directory argument make the run `unknown`. An `unknown` run holds `run_tests` open (`run-parts-open`) and keeps its failures until a full run rebuilds the merge (#3063); a late-ingested dispatch, or one dispatched before a settlement, only adds failures, and a full run of that kind rebuilds nothing. The merge keeps the last 50 runs; when a run of the same input version is pushed out of that window, the run that pushed it is marked `truncated` and holds `run_tests` open the same way, because the dropped failures can no longer be seen. Runs whose input version differs from the latest are dropped from the merge. Per-test exit codes are kept as `failing_test_exits`.

### Run evidence for `run_tests` (#2472)

Completing `run_tests` through the sentinel, `--advance` or `MARK_STEP` (the declaring routes of `recordStepVerdict`) requires evidence. Observing routes (the hook's `recordPass`, the baseline CLI, the UNRUNNABLE accept) do not pass through it; a step already `complete` stays accepted.

| Refusal kind | Meaning | Recovery |
|---|---|---|
| `no-run-evidence` | no recorded run supports the completion | re-run `/run-tests` (the baseline CLI for remaining failures) |
| `run-evidence-ingest-pending` | a dispatch outcome exists but has not been ingested | run `skills/run-tests/scripts/show-dispatch-outcome.sh --session <sid>`, then repeat the operation |

A refused operation ingests nothing itself; only the read-only script's own PostToolUse does. The declared-pass annotation (`run_outcome=pass`, `provenance=declared`) on complete is gone; a skip still clears `run_outcome`. The remaining deliberate exits are `WORKFLOW_RUN_TESTS_NOT_NEEDED`, `WORKFLOW_OFF`, the UNRUNNABLE accept and `RESET_FROM`. `write_tests` evidence is narrowed alike: a changed file counts only under `tests/` or `test/` with a basename of a registered test language.

## Hardening

- Labels in the marker are validated against the registry, never trusted from the test.
- The result env reaches the child only and is removed by its consumer before test code runs; the pytest wrapper also drops its own directory from `sys.path` so `pytest.py` never shadows the real package.
- The pytest wrapper runs pytest in a child process that receives only a scratch `cases.tsv` path; the wrapper copies the records, checks the version and writes the marker itself, and maps the child's exit code (5 with no record → 77, any other nonzero → 1), so test code can neither write `unrunnable` nor exit 79.
- The registry pins `pytest` only and `uv run` picks the interpreter, so the pytest wrapper keeps to Python 3.8 syntax and library calls; the node reporter relies on node emitting `test:start` in declaration order, which keeps a case under its own suite when sibling suites run concurrently. A result that arrives out of that order is recorded bare as `FAIL` and fails the file, never named under another suite.
- Paths starting with `-` are passed as `./-…` (launcher and `tlr_exec_plain`) or after `--` (pytest) or as an absolute path (node), never as an option.
- Pester's `Run.Path` is wildcard-escaped, so `a[1].Tests.ps1` runs only itself; `{nativePathSq}` doubles ASCII `'` and U+2018..U+201B.
- `timed_exec` (`bin/lib/timed-exec.sh`) returns 124 on both the GNU `timeout -k 2` path and the perl fallback, and kills the whole process group. GNU `timeout` exits 137 when a TERM-ignoring command needed the KILL; `timed_exec` returns 124 for it once the limit has passed (a command that dies of KILL earlier keeps 137), and `rac_classify` reads 137 at the deadline as TIMEOUT (124) as well, so a TIMEOUT means the same on every host.
