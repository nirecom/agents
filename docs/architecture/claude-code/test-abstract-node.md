# Test Abstract Node

Every test run of the workflow goes through one door, the test abstract node (`bin/lib/test-abstract-node.js`, #2488), so that where a run executes can change without touching the readers of its results.
The place a run executes is a test compute node: a module under `bin/lib/test-compute-node/`, laid out like the forge layer (`<layer>/<node>.js`). Only the `local` test compute node (this host) exists today; adding other test compute nodes, and the state they need, is #3209.

## Contract

A test compute node changes where a test runs, never what the run reports: the result lines (file-level, case-level, `Results:`, `RUN_CONTRACT:`; [test-result-contract.md](test-result-contract.md)) and the exit code reach the caller unchanged by a single byte.

- `runSuite(request, launch)` hands the run to the caller's own `launch` and returns its value untouched; it parses and rewrites no output. `request` is `{cwd, args, env, timeoutMs}`.
- `runFile(request)` runs one test file again (`{wt, rel, timeout, logdir, seq, cwd, env?, baseEnv?}`) and returns the test's exit code; the outcome is read from the `<logdir>/<seq>.*` markers, as before. `env` is laid over `baseEnv`, which replaces `process.env` as the child's base env and picks the bash; the test debt audit passes it ([test-debt-audit.md](test-debt-audit.md) "Env of the test children").
- Both add `RUN_ALL_TEST_COMPUTE_NODE=<name>` to the child environment. The variable is a tag that tells `tests/run-all.sh` which test debt ledger rows apply ([test-result-contract.md](test-result-contract.md) "Pins from the test debt ledger"); it never selects the node.

## Choosing the test compute node

`resolveNode(projectRoot)` reads `TEST_COMPUTE_NODE`: the effective `.env` first (the global `.env` with the repo's `.env.local` over it, `readEffectiveEnvFile`), then the process environment. Blank or unset means `local`.

An unknown name throws `UnknownTestComputeNodeError` (code `UNKNOWN_TEST_COMPUTE_NODE`) and never falls back to `local`, the same no-fallback rule as the forge layer: a run silently moved to another host would report results from a place the user did not choose.

Exception: a copy of `bin/lib` without `hooks/lib` (run-tests baseline fixtures) has no `.env` reader and reads as "no `.env` value".

## Callers

| Caller | Operation | Notes |
|---|---|---|
| `bin/worker-dispatch/workers/test-runner.js` (the `/run-tests` run) | `runSuite` | `launch` is the worker's own spawn, so its invariants (fixed binary, env allowlist, family cwd) stay in the worker. It also passes `RUN_ALL_PIN_BASE` (the merge base, or `none`). `hooks/lib/worker-dispatch-registry.js` lets `RUN_ALL_TARGET_ROOT`, `RUN_ALL_TEST_COMPUTE_NODE` and `RUN_ALL_PIN_BASE` through, and `USER`: without it `claude` on macOS reports "Not logged in", so TL3 tests fail |
| `rtb_exec_one` (`bin/lib/run-tests-baseline-exec.sh`), the run-tests baseline re-run | `runFile`, through the CLI | A thin wrapper: it reads `RUN_TL3` / `RUN_TL4`, then runs `node bin/lib/test-abstract-node.js run-file` and builds `RTB_EXEC_*` from the markers. Its name, arguments and outputs are unchanged |
| `bin/audit-test-debt` ([test-debt-audit.md](test-debt-audit.md)) | `runSuite`, then `runFile` per FAIL | `launch` is a plain `spawnSync` of `<bash> tests/run-all.sh` over the env the audit was launched with (`AGENTS_BASH_PATH` of that env, else `bash`) |

The main run and its re-run use the same test compute node: both resolve `TEST_COMPUTE_NODE` by the rule above from the checkout they run in, so a failure is re-run where it was seen.
The re-run applies no test debt ledger pins.

## CLI

`bin/test-abstract-node run-file --wt <dir> --rel <path> --timeout <s> --logdir <dir> --seq <n>` (all five flags, each once) runs `runFile` with the current directory as `cwd`. Exit: the test's exit code, 2 when the test never launched, and 2 on a usage error or an exception (an unknown test compute node included).

The bash → node → bash hop would let MSYS rewrite path-like values; `rtb_exec_hop_save` saves `HOME`, `TMP`, `PATH` and the others verbatim before node (with `MSYS2_ENV_CONV_EXCL='*'`), and `rtb_exec_hop_restore` puts them back first thing in the re-run script, so the test sees what an in-process run saw.

## The `local` test compute node

`bin/lib/test-compute-node/local.js` (`NAME = "local"`):

- `runSuite` gives `launch` the script `tests/run-all.sh` with the request's `cwd`, `args`, `env` and `timeoutMs`.
- `runFile` runs `bash local-run-file.sh <wt> <rel> <timeout> <logdir> <seq>`. That script holds what `rtb_exec_one` ran in-process before: the base checkout's own launcher (`<wt>/bin/lib/run-all-launch.sh`, else this checkout's; [test-language-registry.md](test-language-registry.md) "Baseline checkout"), `RUN_TL3` / `RUN_TL4` from this checkout's `run_all_carried_read`, a per-run isolation directory with the session ids unset, the decoy, command guard and worktree-change detection, and a watchdog 10 s over the launcher's own timeout. The `bash` is the base env's `AGENTS_BASH_PATH` when it is an absolute path (the bash the cron jobs installer resolved; [cron-jobs.md](cron-jobs.md#which-bash)), else `bash` on PATH, as in `bin/audit-test-debt`'s `launch`. It writes `<logdir>/<seq>.{state,timedout,unrunnable,unsupported,decoyhit,nolaunch,res,out,err,rc}`.
