# Test Debt Audit

The test debt audit (`bin/audit-test-debt`, modules in `bin/lib/audit-test-debt/`, #2488) runs the tests of the default branch on one test compute node — each night the ones the changes since the last audit touch, and the whole suite once every 7 calendar days (#3291) — finds the tests that fail, run too long or are too long, ties each to the change that brought it in, and proposes the result as a pull request against the test debt ledger (`tests/test-debt-ledger.tsv`).
Without it a test that already fails on the default branch blocks every session's `run_tests` until someone notices, and nobody can tell which PR broke it. The ledger's pinned failures are what lets a session's run report them as `XFAIL` ([test-result-contract.md](test-result-contract.md) "Pins from the test debt ledger").

It is meant to run unattended once a day as an entry of the nightly job list that `bin/nightly-jobs` runs (runner and its installers: [qcd-kpi.md](qcd-kpi.md#nightly-runner)). The installer registers that task by default (`install/linux/audit-test-debt.sh`, `install/win/audit-test-debt.ps1`); `AUDIT_TEST_DEBT_SCHEDULE=off` makes it unregister the task, and any other value than `on` / `off` fails the step without touching the task. The task always runs the main checkout (`AGENTS_MAIN_ROOT`, else the parent of git's common dir), so an install from a linked worktree never registers the worktree's path.
The #2488 scheduled task `audit-test-debt` that ran this command alone is replaced by that runner; rerunning the installer moves an existing host over.

## Command

`bin/audit-test-debt [--node <name>] [--dry-run] [--force] [--full] [--file-timeout <s>] | --release-lock [--node <name>]`, run from inside the audited repository.

| Exit | Meaning |
|---|---|
| 0 | audited; origin's HEAD already audited completely (`already audited <sha12>; nothing to do`, without `--force`); or a live run already holds the lock (`previous run in progress …; nothing to do`) |
| 1 | a stale lock, an invalid run (a HIT), a run-all batch that exited 2 or 4, a publish that did not land, or another failure |
| 2 | usage (including `--file-timeout` above 1739), not inside a repository, an unknown test compute node, or `--node` that is not the node this host resolves |

The test compute node is the one the test abstract node resolves from `TEST_COMPUTE_NODE` ([test-abstract-node.md](test-abstract-node.md)); `--node` only asserts it. `--dry-run` does everything but publish. `--force` runs even when origin's HEAD is already audited completely (see the skip below). `--full` starts a new full generation without the test selection, and also disables the skip. `--file-timeout` sets `RUN_ALL_TIMEOUT_SECONDS` (default 900, at most 1739).

**Why 1739.** The audit's run-all runs as the maintenance class, and a user run waits for the lanes it yields at most one file timeout plus one heartbeat (60 s) ([test-host-lanes.md](test-host-lanes.md) "The maintenance class"). That wait must stay strictly under the run-all lane wait cap of 1800 s, past which run-all exits 4; 1739 + 60 = 1799.

**Skip.** Right after taking the lock, before any checkout, the audit fetches origin with `--prune` (so a deleted audit branch no longer answers) and reads the trailers of the tip of `origin/audit-test-debt/<node>`. When `Audit-Head` is the current `origin/HEAD` sha and `Audit-Complete` is `yes`, the run prints `already audited <sha12>; nothing to do` and exits 0. A tip without the trailers never skips.

## Origin access

A run that a scheduler starts has no ssh-agent and no terminal, so an SSH origin would hang or fail at the first fetch. The audit's own git (fetch, push, `ls-remote`) therefore reaches origin as `bin/lib/audit-test-debt/origin-access.js` decides, right after the lock is taken:

- **forge-https** (default): when origin is on a forge whose codehost descriptor answers `gitHttpsAccess` (GitHub at `github.com`; GitLab at `gitlab.com` or the host `GITLAB_HOSTNAME` / `GITLAB_SSH_HOSTNAME` name, read from the project's env files), every git call gets `-c url.<https>.insteadOf=<url>` and `pushInsteadOf` for the configured fetch and push URLs, `credential.helper=` (clearing the user's helpers) then the forge CLI's helper (`gh auth git-credential` / `glab auth git-credential`) for that host, and `GIT_TERMINAL_PROMPT=0`. Keying the rewrite by the whole URL makes it longer than any user prefix rule, so it wins over those. When origin has several `pushurl` values (a mirror setup), the list is reset and replaced by the one expected HTTPS URL (git 2.46 or later), so a push never goes to the same destination twice.
- **as-is**: `AUDIT_TEST_DEBT_FORGE_HTTPS=off` (read from `.env`, default `on`), or an origin on no such forge, leaves origin as configured; SSH then needs the ssh-agent pass-through.

The forge lookups for pull requests keep the unwrapped git. Before any fetch, `bin/lib/audit-test-debt/preflight.js` checks, in order, and exits 1 on the first failure with its ways out:

1. When `AGENTS_BASH_PATH` is set, that bash runs `uname -s` (a Git Bash on Windows) — else it names `NIGHTLY_JOBS_BASH` ([qcd-kpi.md](qcd-kpi.md#nightly-runner)).
2. In forge-https, the wrapped git reads the expected HTTPS URL for both fetch and push, and `remote get-url --push --all` must return that URL alone (an older git that cannot reset a multi-value `pushurl` stops here, before any push). A global `insteadOf` keyed by the same whole URL is read first and wins, so a mismatch names that rule and `AUDIT_TEST_DEBT_FORGE_HTTPS=off`.
3. `git ls-remote -q origin HEAD` answers within 60 s — else it names `gh auth login` / `glab auth login` and the off switch (forge-https), or the ssh-agent pass-through (as-is), and the installer re-run.

## Env of the test children

The children that make the test results (the plan listing, the suite batches, `bin/select-tests.sh`, the FAIL re-runs and the heavy judgment) get the env the audit was launched with (`bin/lib/audit-test-debt/child-env.js`), never the audit's own `process.env`.

Why: reading a setting through `hooks/lib/load-env.js` writes the `.env` / `.env.local` values into `process.env`, so a test would see settings no `/run-tests` session hands it, and the audit would pin failures that exist nowhere else.
Cutting at the child's start holds however many places in the audit read `.env`.

- `git` and the forge CLI are not test children and keep the audit's `process.env`.
- The env is copied before anything reads `.env`. `audit()` requires it and has no fallback to `process.env`.
- A blank or missing `AGENTS_MAIN_ROOT` is filled with the root the audit reads `.env` from, so `tests/run-all.sh` still finds its own settings (`RUN_TL3`, `RUN_TL4`, `TL3_MODEL`, the lane cap) in the state checkout, which has no `.env`.
- The suite and the re-run differ in nothing: the same base env, the same bash (`AGENTS_BASH_PATH` of that env, never one only `.env` names) and the same working directory, so a stable test never looks flaky.
- A setting that only the launching repository's `.env.local` holds reaches no test child; put a setting the audit needs in `.env`.

## Where state lives

`<RUN_ALL_CACHE_DIR, default $HOME/.claude/run-all>/test-debt-audit/<node>/`, one directory per test compute node (a node name must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`):

| Path | Content |
|---|---|
| `last-ok.tsv` | `kind<TAB>path<TAB>sha`: the last audit that saw the path clean (xfail: PASS; heavy: measured and not HARD) |
| `last-run` | the sha of the last valid audit; read only for freshness, never as a range start |
| `observed.tsv` | `path<TAB>sha<TAB>epoch`: the last published observation of each test path (a `SKIP` counts). Written only after a successful publish, so the paths a run observed but could not publish run again first next time; a lost file makes every plan path count as not yet observed, so the next run targets all of them, in plan order |
| `not-run.txt` | the paths the last published run did not reach (one per line); written only after a successful publish |
| `last-marker` | the trailers of the last commit this host published; the generation record when the audit branch has none (deleted, or an old tip). Written only after a successful publish |
| `flaky-streak.tsv` | `path<TAB>count<TAB>YYYY-MM-DD`: for each `flaky` row of this node on the default branch, the nights in a row the path passed in the first run, and the day last counted ("Removing a `flaky` row" below) |
| `durations/` | this node's own duration ledger (`RUN_ALL_DUR_DIR`), so the audit's measurements never mix with sessions'. Lanes stay under `RUN_ALL_CACHE_DIR`, so the host-wide lane cap is shared with sessions |
| `lock` | `{pid, startedAt}` of the running audit |
| `checkout/` | the linked worktree the suite runs in |
| `logs/` | the re-runs' markers and result directories, rebuilt each run |

The state is local to the host. Keeping it on a test compute node that does not persist between runs belongs to #3209.

**Lock**: a live holder means "running" and the new run exits 0. A dead holder is stale: it is never taken over, the run exits 1, and only `--release-lock` removes it (refused while the holder lives), so a crashed run is looked at before the next one.

**Checkout**: `git fetch origin`, the default branch from `refs/remotes/origin/HEAD`, then `checkout/` detached at that sha and `git clean -fdx`. Before every clean the audit checks that the directory's real path is the state checkout, that its git common dir is the audited repository's, and that it is not the main worktree, so a clean never reaches another tree.

## One run

1. The mode (`generation.js`). Why: a whole suite every night costs a node most of a day although most nights change few tests, so a night runs what the change touches and the whole suite is covered once per generation. The generation record (the five full trailers, below) is read from the audit branch's tip, else from `last-marker`; the delta origin is the tip's `Audit-Head`, else `last-marker`'s, and is usable only when it resolves to a commit (`rev-parse --verify`) that is an ancestor of HEAD (`merge-base --is-ancestor`).

   | Condition | Mode |
   |---|---|
   | `--full`, no record, an unusable origin, or a `done` generation started 7 or more host-local calendar days before this run | a new full generation (`running`, started now at HEAD) |
   | a `running` generation | the same generation, continued (full) |
   | otherwise | a delta run from the origin |

   The run prints `delta run from <sha12>: <n> of <m> path(s)` or `full generation (new|continued): <n> of <m> path(s)`.
2. The path list: `tests/run-all.sh --print-plan --all` in the checkout; its `plan` rows' path column is the whole set the suite could run. The targets (`targets.js`) are the plan paths in the union of: (i) the paths not observed in the generation (no `observed.tsv` row, or one older than `Audit-Full-Started`; a new generation observes nothing yet, so it runs the whole plan); (ii) the tests `bin/select-tests.sh <origin>` relates to the change since the origin (not run in a new generation, nor when the origin is HEAD); (iii) this node's xfail rows of the latest base ledger with the audit branch's delta laid on it, so a pin is re-checked every night; (iv) the paths in `not-run.txt`. A selection that exits non-zero, cannot start, or passes its 30 min timeout fails the run (exit 1, nothing published) with `fix it or run with --full`, because an empty answer must mean "no related test".
3. The targets in batches (`runSuiteBatches`), each a `tests/run-all.sh --deadline <s> <paths…>` through `runSuite` with `TEST_LANES_CLASS=maintenance`. The paths not yet observed in the generation come first, then the rest; inside each group the oldest observation first (never observed is the oldest), ties in plan order. A batch is 200 paths (`BATCH_FILES`). Each run reads the checkout's committed ledger, so already pinned failures report as `XFAIL`.
4. The run deadline is 20 h from the start (`RUN_DEADLINE_MS`). A batch starts only while the time left covers the longest batch so far (2 h before any batch finished), and gets the time left as its `--deadline`; a 23 h watchdog (`WATCHDOG_MS`) bounds the whole run. A batch that exits 0, 1 or 77 is completed. One that exits 3 (its deadline) or is killed by the watchdog, and every batch not started, is not run: its paths are reported as `not run: <n> (rotated to the next run)`, listed in `not-run.txt`, and come first next time because they stay unobserved. A batch exiting 2 or 4 aborts the run (exit 1, nothing published).
5. A column-0 `HIT:` line in the plan or a completed batch makes the run invalid: the HIT lines are printed with the checkout, repository and state paths replaced by `<dir>`, the exit is 1, and neither the ledger nor the state changes.
6. Each FAIL that did not time out is re-run once through `runFile`, so a failure is pinned only when it reproduces. A re-run that could not finish before the watchdog is not started and is reported `not-rerun`.
7. The xfail, heavy and long judgments below build the next ledger. A row whose case name is not a safe case name (the same check as the run's own pins) is dropped before validation with `dropped unsafe case: <path>`, once per path, and its diff line is never printed, so an unchecked string from `cases.tsv` never reaches a pushed ledger. Rows that name a missing file are dropped too ("Removing a row whose file is gone" below). The ledger is then validated and printed as a diff (`test debt ledger diff (test compute node <node>, <sha>):`, then `- row` / `+ row`, or `(no change)`). Each removal under the two "Removing" rules is named with its reason, `removed flaky: <path> (7 consecutive PASS)` or `removed: <path> (no such file)`. These lines come from the publish attempt that landed (under `--dry-run`, after the diff), so a file that reached the base during the run is not reported as removed.
8. A `running` generation turns `done` at HEAD (`Audit-Full-Done-Head`) once every plan path was seen in this run or observed since `Audit-Full-Started`. Unless `--dry-run`, the ledger is published with the trailers; only a publish that lands writes `observed.tsv` (the paths of the completed batches at HEAD, `SKIP` included), `not-run.txt` and `last-marker`, then `last-ok.tsv` and `last-run`. A publish that does not land prints the last diff and exits 1 without writing these, so the next run repeats the same mode and targets. `--dry-run` writes `last-ok.tsv` and `last-run`, never `observed.tsv`, `not-run.txt` or `last-marker`. `flaky-streak.tsv` differs: a count goes up only when the publish lands, while a reset to 0 is written before publishing, so it also survives a failed publish and `--dry-run`.

The rotation is local to the host: test compute nodes share only the published `Audit-Complete` marker, never their `observed.tsv`. Output names only repository-relative paths, never a host name or an absolute path.

## Judgments

Each judgment replaces only this node's rows of its kind whose path this run observed; a not-run path keeps its row, and other nodes' rows stay (the one exception is a row whose file is gone, below). Observed means: for xfail, a path a completed batch reported `PASS`, `FAIL`, `XFAIL`, `XPASS`, `TIMEOUT` or `UNRUNNABLE`; for heavy, a path the duration judgment measured or that timed out; for long, every path, as it is judged from the HEAD tree alone. A `SKIP` (the file skipped itself) counts as observed for the generation and the completeness, but is never judged, so it neither adds nor removes a row. An unchanged result leaves the ledger untouched.

| Kind | Observation | Ledger result |
|---|---|---|
| xfail | FAIL, reproduced on the re-run (non-zero exit, not 124) | `pinned`, one row per FAIL case of the re-run's `cases.tsv`; `(file)` when there are no case records, a failure outside a case, or no FAIL case |
| xfail | FAIL, re-run exit 0 | `(file)` row in state `flaky` (not a pin), count +1, range start kept; an existing `pinned` row stays pinned |
| xfail | FAIL with no re-run, or a re-run that timed out or never launched | reported `not-rerun`; no change |
| xfail | `XPASS` | exactly that row is deleted |
| xfail | `XFAIL` | the row stays |
| xfail | `UNRUNNABLE` | reported `unrunnable`; never ledgered |
| heavy | TIMEOUT | heavy at once (value `timeout`, or the old value) |
| heavy | duration tier HARD | heavy, value = median seconds |
| heavy | measured, not HARD, enough samples (`TEST_TIME.minHardSamples`) | the row is cleared |
| heavy | not measured | the row is kept |
| long | a `tests/**` `.sh` / `.js` / `.py` / `.ps1` file (outside `_archive`) over the code HARD line limit | `long`, value = line count; an existing row keeps its range and prs |

A `long` row may name a file at any depth, because it names the file to split; an xfail or heavy row names a top-level test file `tests/<category>/<file>`.

### Removing a `flaky` row

A `flaky` row on the default branch is removed once its path passes in the audit's first run on 7 nights in a row (`flaky-streak.js`); a `pinned` row of the same path still leaves only through `XPASS`.

- A night is the host-local calendar day the audit started, and one day adds at most one, `--force` reruns included.
- Only a first-run `PASS` counts. A re-run runs the file alone, so counting it would remove a row that fails in every batch and then register it again.
- A first-run FAIL, `XFAIL` or timeout sets the count to 0, also later on the same day. `SKIP`, `UNRUNNABLE`, a not-run path and a skipped audit leave it unchanged.
- A run made invalid by a HIT, or aborted by a batch, records nothing.
- While the removal is unmerged, each observed `PASS` removes the row again. A FAIL restores it, and a row gone from the default branch loses its count.
- A `flaky` row that exists only on the audit branch still leaves on one `PASS`.

Why 7: in the 7 audited nights measured for #2488, 4 nights already removed no row that failed again, but two rows had passed 3 nights, failed, then passed 3 more; 7 is the longest run the measurement supports. The count is local to the host, so a lost file only delays a removal. A rarely failing test can still pass 7 nights in a row; it is registered again on its next FAIL, and as `flaky` rows are not pins no session result changes.

### Removing a row whose file is gone

An xfail or heavy row of any node whose path is not in the tree is dropped. The tree is the base rev each publish attempt writes on (the audited HEAD for the printed preview and `--dry-run`), so a file added to the base during the run keeps its row. A tree that cannot be listed fails the run instead of reading as empty. `long` rows are judged from the whole tree anyway. A renamed file loses its old row and is registered under the new path when an audit sees it fail or run long again.

## Attribution

A row's `range` is `<from12>..<to12>` or `baseline`:

- xfail: from the path's `last-ok.tsv` sha, else the sha of its last `observed.tsv` observation, else `Audit-Full-Done-Head` (the last head where the whole plan had been observed), else `baseline` (no audit could have seen it). `last-run` is never a start: a delta run did not run the path at that sha.
- heavy: the same order; with none of them it waits until the samples reach the minimum and then takes `baseline`.
- long: `git log --follow` newest first to the first commit still within HARD, up to HEAD; a file over HARD since its creation takes its creation commit; a walk over 500 commits gives `baseline`.

`prs` lists the references of the range's `git log --first-parent` commits: `(#N)` in a subject (GitHub) and `See merge request <path>!N` in a body (GitLab). With no reference it is the short sha of the oldest commit; `baseline` gives `-`. Only git is read, never a forge API.

**Grouping**: new pins of one run whose failure text matches (sha256 of the normalized `fail-details.tsv` body, the run-tests baseline normalizer) and that share a range get one `g-<12 hex>` group, so one cause reads as one item; a lone pin keeps `-`.

## Publishing

The ledger is the only file the audit commits: fetch the base branch, detach at `origin/<base>`, write the ledger, and commit it alone as `test debt ledger: audit of test compute node <node>`. It is pushed to `audit-test-debt/<node>` with `--force-with-lease=<branch>:<remote sha>`, never to the base branch. When the audit's checkout has no git identity (a scheduled run), it sets a local one there.

**Trailers.** Every publish commit carries `Audit-Head: <audited sha>`, `Audit-Complete: yes|no` and `Audit-Not-Run: <n>`. `yes` means every plan path was observed at that sha, either in this run or in an earlier run whose publish landed (`observed.tsv`), so one audit of a HEAD may span several runs. The skip reads these trailers.

The full generation record follows as five trailers, written together or not at all; a tip whose five are missing or malformed has no record (a new generation starts):

| Trailer | Value |
|---|---|
| `Audit-Mode` | `full` or `delta`: what this run was |
| `Audit-Full-Started` | epoch seconds the generation began |
| `Audit-Full-Start-Head` | the HEAD sha the generation began at |
| `Audit-Full-State` | `running` until every plan path has been observed in the generation, then `done` |
| `Audit-Full-Done-Head` | the HEAD sha of the last generation that reached `done`, or `none` |

**Branch delta.** Each publish starts from the latest base ledger, not the checkout's. When the branch has an open PR, or its tip is not yet merged into the base, the branch's own change since its merge-base with the base (rows added, changed or removed) is laid onto the latest base ledger key by key; a key the base itself changed since that merge-base keeps the base's row. The audit's verdicts on the observed paths then apply on top. So a later push, from this run or another host, never drops a change already on the PR. No merge-base fails the run instead of dropping the change.

**Marker-only commit.** When the ledger to write equals the base's (no verdict change and no branch delta left), the commit is `--allow-empty` and carries only the trailers: the branch moves to record the audit, an open PR is updated by the push, and no PR is created.

**Retry.** A push the lease refused (`! [rejected]`: the branch moved) is retried on a fresh fetch with the branch delta and ledger rebuilt, up to 3 times (`PUBLISH_RETRIES`); then the run prints the last diff and exits 1, writing no state but the `flaky-streak.tsv` resets, and can simply be run again. A hook's `[remote rejected]` or a network error is never retried and also exits 1.

An open PR for that branch is reused (its content is updated by the push), so repeated audits never open duplicates; otherwise, when the ledger changed, one is created through the forge (`openPullRequestForBranch` / `createPullRequest` in `hooks/lib/forge/`). A forge with no means to open one gets the branch pushed and the message `open the PR by hand`. A merge is always a human's.
