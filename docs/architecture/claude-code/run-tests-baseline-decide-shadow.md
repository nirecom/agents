# run-tests-baseline Decide Shadow

`bin/run-tests-baseline` re-runs each failing test file alone on the branch and at the merge base, and classifies it by comparing the two runs (#2688, [test-result-contract.md](test-result-contract.md) "Baseline acceptance of failing tests").
Each half of that comparison is a comparison side: the branch side or the merge base side.

In the old path the two comparison sides read the same `RTB_EXEC_*` outputs of `rtb_exec_one` in two separate case statements (`rtb_branch_run_one` in `bin/lib/run-tests-baseline-branch.sh`, and the base stage written inline in `bin/run-tests-baseline`), and Table 1 / Table 2 are spread over shell functions.
It reads the same fact differently on the branch side and the merge base side in six places, and only one of them was documented as intended.

Group #3066 replaces this with one parser and one table.

**Current state (#3071).** The live classification is decide's: `bin/lib/run-tests-baseline-live.sh` overrides the old path's answer per layer (1 parser, 2 groups i and iii, 3 group ii, 4 group iv). `RUN_TESTS_BASELINE_DECIDE_LIVE` selects the layers: unset or `on` = `RTB_LIVE_LAYERS_DEFAULT` (`1,2,3,4`), `off` = all old, `old=<n>[,<n>]` = those layers old (layer 1 old makes 2–4 old). A failed live batch falls back to the old reading for its layers. The old path still runs as the shadow's oracle, so two sets of reading rules exist on purpose until `bin/run-tests-baseline-divergence --check` passes (see "Divergence log").

**History (S2: #3068, #3069, #3070).** The parser and the table were first added as a shadow only: the live classification stayed the old one, and the new code ran next to it, compared answers and wrote a divergence log. The sections below describe those pieces; "live" in them means whichever reading the switch makes live.

## Comparison side result (#3068)

`parseComparisonSideResult(execOutputs, errHitLines)` in `bin/lib/run-tests-baseline-comparison-side-result.js` turns one `rtb_exec_one` call into a comparison side result: the facts of re-running one test file alone on one comparison side.

- Input: the `rtb_exec_one` return code, `RTB_EXEC_{RC,STATE,TIMEDOUT,UNSUPPORTED,DECOY,UNRUNNABLE}`, and the hit lines of the run's err file.
- Output: exactly four fields, `{verdict, termination, exitCode, hitKind}`.
  - `verdict` / `termination` reuse the file result vocabulary of [test-result-contract.md](test-result-contract.md); only `launcher-setup-failed` (return code 2) and `interrupted-by-outer-watchdog` (the `rtb_exec_one` watchdog fired without a launcher `TIMEOUT` state) are added.
  - An empty or unknown launcher state reads as `?` / `?`; the state string itself is not kept.
  - `hitKind` is `none`, `command-guard-hit-only`, or `root-decoy-or-worktree-change`, using the same regular expression as `rtb_branch_guard_only_fail`.
- The parser takes no comparison side argument: the branch side and the merge base side get the same facts from the same input. How a comparison side reads those facts (interrupted, ambiguous, and so on) belongs to the decide table, not to the comparison side result.
- "Could not be observed" is a `termination` other than `completed`; no new word is coined. #3072 derives the classification's `base_observation` column from it (`not-observed`; see [test-result-contract.md](test-result-contract.md) "Baseline acceptance of failing tests"). It is distinct from the case-level `UNOBSERVED`.

## Decide table (#3069)

`decide(input)` in `bin/lib/run-tests-baseline-decide.js` maps two comparison side results to the live `(class, detail)`.

- Input, exactly four keys: `branchResult` (the branch side comparison side result), `baseResult` (the merge base side comparison side result, or `null` when the merge base side did not run), `testFileChange` (`changed` / `unchanged` / `unknown`, from `rtb_test_changed`), and `caseComparison` (the case comparison verdict read three ways: branch records as a normal run, as an interrupted run, and ignored).
- Output: `{class, detail}`; `{needsBaseResult: true}` when the merge base side result is required; or `{decidedOutsideDecide: <id>}` when the four inputs cannot decide it.
- The detail vocabulary is the live one; `disposition.js` (proof / auto / rerun / pending, approvable) is outside decide.

**The table is data.** Why: a classification spread over shell case statements cannot be checked for gaps or overlaps; a table of rows can.

- `bin/lib/run-tests-baseline-decide/rows.js` holds the rows. Each row is `{id, group, discrepancyId?, fieldRead?, when: {anyOf: [conj]}, output}`. Groups: (i) decided by the branch result alone, (ii) merge base side readings, (iii) each branch result kind entering Table 1, (iv) Table 1 case comparison rows.
- Rows are mutually exclusive and order-independent: `evaluate.js` is a pure interpreter (`matchDecideRows(rows, input)` returns every matching row), and `decide` throws unless exactly one row matches. A test enumerates the whole input domain and asserts exactly one row for each input.
- `when-builder.js` holds the and/or builders that keep `rows.js` compact.
- `bin/lib/run-tests-baseline-decide.js` is dispatch and re-export only.
- Neither decide nor the parser depends on the shell libs or on `disposition.js`.

**Details decided outside decide** (`details-decided-outside-decide.js`, a closed list with the deciding input of each entry):

- decided before any run: `worktree-create-failed`, `missing-at-base`, `home-claude-ref`, `budget-exhausted`, `exceeds-budget`, `exec-setup-failed`;
- needing an input decide does not have: `exit-<N>-then-pass` (the first failing exit of the branch side), `base-launcher-predates-result-conversion` (the language's `launch.wrapper`), `state-<X>-at-base` (the unknown launcher state string);
- produced only by the reuse paths (a separate list): `ledger-same-base`, `inherited-from-*`, `preexisting-inherited`.

Keeping these three input-bound details outside decide keeps the decide input and the comparison side result fields as the intent fixed them; the cost is that the shadow does not compare them (they are counted as `no_comparison`).

## Recorded discrepancies

`recorded-discrepancies.js` records the six places where the branch side and the merge base side read the same fact differently. Each record holds the combination, the live reading of each comparison side, a judgment (`intended` / `inconsistent`), its reason and evidence, who confirmed it, and the hand-off to #3071.

| # | Combination | Judgment | Explains a shadow mismatch |
|---|---|---|---|
| 1 | FAIL with rc 124/142 | intended | no |
| 2 | no state, rc 124/137/142/143 | intended | no |
| 3 | FAIL whose only hits are command guard hits | inconsistent | yes |
| 4 | no state, wrapper language | inconsistent (merge base side reading is outside decide) | yes |
| 5 | SKIP (state SKIP or rc 77) | intended | no |
| 6 | unknown launcher state | intended (merge base side reading is outside decide) | yes |

- For an `intended` record decide splits its rows by comparison side and matches the old code on both.
- For an `inconsistent` record decide takes one reading, so the other comparison side mismatches.
- `findRecordForMismatch(input, live)` returns a record only when all three hold: the record has `explainsShadowMismatch` (3, 4, 6), its combination matches the input, and the live `(class, detail)` equals the record's reading for the matching comparison side. A mismatch that no record explains is `unrecorded`.
- #3071 settled records 3, 4 and 6: record 3 takes decide's reading on both comparison sides; the merge base side readings of 4 and 6 stay outside decide as named exceptions ([test-result-contract.md](test-result-contract.md)).

## In-run shadow (#3070)

The shadow is two insertions into `bin/run-tests-baseline`, both in `bin/lib/run-tests-baseline-decide-shadow.sh`; neither changes the live path's behavior.

1. `rtb_decide_shadow_install`, right after the libs are sourced, wraps `rtb_exec_one`. The wrapper calls the original (`rtb_exec_one_unwrapped`), appends one TSV line per call to a capture file (`${LOGDIR}.decide-shadow-capture.tsv`: comparison side, rel, logdir, `RTB_EXEC_SEQ`, return code, `RTB_EXEC_*`), and returns the original return code. It does not read stdin, start node, or touch any `RTB_EXEC_*` value; a failed append is ignored.
2. `rtb_decide_shadow_compare_before_handoff`, after the classification file is written and before the hand-off to state, runs the comparer. The parent only copies `CLS` / `DET` into an input TSV; a background subshell writes the rename map and the test file changes, then runs `bin/lib/run-tests-baseline-decide-shadow.js` (`main.js` reads the inputs and writes the log, `compare-one.js` compares one test) once.

**Why it cannot change the live result:** by the time the comparer starts, every budget decision and every `CLS` / `DET` is final; the comparer writes neither the classification file nor stdout, its exit is ignored, and the function always returns 0. Exit, stdout, state and the classification file are therefore the same with the shadow on, off, failing or hanging; the isolation tests assert exactly this.

**Time bound:** the comparer is capped at 10 seconds by a process-group watchdog, and it is skipped (`budget-short`) unless the run budget still holds those 10 seconds plus 15 seconds for the hand-off and output. The budget values are only read from the timeout lib; the CLI as a whole stays inside the 600-second `/run-tests` Bash call.

**Per-test comparison**, in order:

1. the live detail (without `-via-rename:<old>`) is in an outside-decide list: `outside-decide`;
2. no branch side capture line: `branch-result-reused-from-cache`;
3. decide needs the merge base side result and there is no merge base side capture line: `base-result-reused-from-ledger-or-inheritance`;
4. the capture line cannot be read: `capture-unreadable`;
5. otherwise the test is COMPARED: `match`, `recorded:<id>`, or `unrecorded`.

Before these steps, a row carried from the previous run of the same interval (#3088, `RTB_CARRY`) is `carried-from-previous-run`: this run launched nothing for it, and without its own reason step 2 would name a cache reuse that did not happen. It still gets its log line, so every failing test has one.

**Replaced branch word.** Where layer 2 replaced the old path's branch word, `rtb_live_branch_apply` keeps the old word and the old `CLS` / `DET` in `RTB_LIVE_BR_OLD_*`, apart from `ORACLE_*` (which `rtb_live_base_apply` writes back when the base batch fails). Why: the re-classification leaves no old reading to compare, so a comparison would set the new reading against itself. Such a test is always a COMPARED `unrecorded` row whose live detail ends in `branch-word=<old word>`, before and instead of the five steps above, and also in a run-level skip log; `--check` therefore fails for that run whatever its direction.

The case comparison uses the same `run-tests-baseline-compare/` modules as the live path; `run-tests-baseline-lines.js` row files only feed the reuse paths, which are never compared.

**Run-level skips** count every test as `no_comparison`, except a replaced branch word (above), and name the reason in `SUMMARY`: `budget-short`, `timed-out`, `failed`.

**Kill switch:** `RUN_TESTS_BASELINE_DECIDE_SHADOW=off` makes both insertions no-ops: no wrapper, no capture, no log, no stderr line. `RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST=fail|hang` is a test seam that acts only inside the background subshell.

## Divergence log

- Location: `$(run_all_cache_dir)/baseline/decide-shadow/divergence-<host-token>-<epoch>-<pid>.tsv`, one file per run (`run_all_cache_dir` = `$RUN_ALL_CACHE_DIR`, else `$HOME/.claude/run-all`). Nothing is written to state.
- Retention: when the comparer starts it deletes `divergence-*.tsv` older than `RTB_LEDGER_RETENTION_DAYS` (30 days), so no window can hold a log a full 30 days old. A capture file left by a run that exits before the comparer sits under `TMP_BASE` and is removed by the existing 30-day sweep; no new `trap` is added.
- Format (first line `# run-tests-baseline decide shadow v1`; v2 adds trailing columns only, so a v1 reader still works):
  - `RUN	<epoch>	<HEAD>	<merge base|->	format=v2	direction=<decide-vs-old|old-vs-decide>`
  - `COMPARED	<path>	<live class>	<live detail>	<decide class>	<decide detail>	<match|recorded:<id>|unrecorded>	<branch result JSON>	<base result JSON|null>	<decide row id>`
  - `NO_COMPARISON	<path>	<reason>`
  - `SUMMARY	compared=N	matched=N	recorded=N	unrecorded=N	no_comparison=N	skipped=<reason|->	elapsed_ms=N`
- Path escape: path columns (here and in the capture and input TSVs) carry backslash, TAB and newline as `\\`, `\t`, `\n`. The shell escapes them; `decide-shadow/escape.js` (`decodePath`) is the one decoder every reader uses.
- `direction`: `decide-vs-old` while the old path is live (`RUN_TESTS_BASELINE_DECIDE_LIVE=off`); `old-vs-decide` once decide is live (#3071), judged by `rtb_live_evidence`. A run whose live batch fell back stays `decide-vs-old`, so it is no evidence: a failed branch or base batch, a base batch skipped because the budget cannot hold `RTB_LIVE_BATCH_CAP`, or a batch skipped for want of a temp dir (all set `RTB_LIVE_FELL_BACK`). A run with no test to batch is no fallback. In `old-vs-decide` the live columns hold the old path's reading (`ORACLE_CLS` / `ORACLE_DET`, computed without writing anything), and the decide columns hold the live answer. The recorded discrepancies are symmetric, so the judgment is the same in both directions.
- `old=3` also keeps group iv (layer 4) on the old path: group iv reads both sides, so it is applied only while layer 3 is live.
- `compared + no_comparison` equals the number of tests in the failing list.
- stderr gets one line per run: `run-tests-baseline: decide shadow: compared=N unrecorded=N no_comparison=N log=<path>`.
- Collecting: `bin/run-tests-baseline-divergence [--dir D] [--days N] [--check]` reads v1 and v2 logs of the last N days (default 30), maps each COMPARED row's group to its layer (i/iii → 2, ii → 3, iv → 4, v1 → `unknown`), counts match / recorded / unrecorded per layer and NO_COMPARISON per reason, and lists each unrecorded row with its decoded path. `--check` exits 1 unless, over the window, every run has unrecorded=0 and its SUMMARY line, and the evidence — only the `old-vs-decide` runs, where decide was live — holds at least 20 runs, at least one COMPARED row in each of groups i–iv, and an oldest run at least N−1 days old (N−1, not N, because of the retention above). That is the condition for removing the old path, the switch, the shadow and the recorded-discrepancies hand-off.

## Corpus

- Synthetic corpus: ten `tests/bin/bin-run-tests-baseline-decide-corpus-*.sh` files drive the real CLI against stub launchers over four groups (decided without a merge base side result, merge base side readings, branch result kinds, Table 1 case comparison × test file change) and assert `unrecorded=0`, the expected `compared` / `no_comparison` counts, and `elapsed_ms < 10000`.
- Layer comparison (#3071, opt-in with `CPS_COMPARE_LAYER=<n>` because it adds two CLI runs): `cps_compare_layer` runs one fixture with `old=<n>` and with the default, and every classification difference must name a recorded discrepancy. Only the `base-result-markers` corpus file calls it.
- Existing reproduction tests (#2956 / #3015 / #3037 / #3047 / #3055, rename source, branch cache) run the same divergence-log check after each CLI call.
- Past state: the `(class, detail)` pairs seen in past `baseline_classification` records, collected once as data, must each be reachable by decide or listed outside decide (the inputs are not kept in state, so this checks reachability only).

Related: [test-result-contract.md](test-result-contract.md) owns Table 1 / Table 2 and the acceptance rules; [state-dirs.md](state-dirs.md) owns the state directories.
