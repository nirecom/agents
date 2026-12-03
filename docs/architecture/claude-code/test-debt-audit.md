# Test Debt Audit

The test debt audit (`bin/audit-test-debt`, modules in `bin/lib/audit-test-debt/`, #2488) runs the whole suite of the default branch on one test compute node, finds the tests that fail, run too long or are too long, ties each to the change that brought it in, and proposes the result as a pull request against the test debt ledger (`tests/test-debt-ledger.tsv`).
Without it a test that already fails on the default branch blocks every session's `run_tests` until someone notices, and nobody can tell which PR broke it. The ledger's pinned failures are what lets a session's run report them as `XFAIL` ([test-result-contract.md](test-result-contract.md) "Pins from the test debt ledger").

It is meant to run unattended from a scheduled task once a day; setup is opt-in ([README.md](../../../README.md) "Scheduled test debt audit (opt-in)").

## Command

`bin/audit-test-debt [--node <name>] [--dry-run] [--file-timeout <s>] | --release-lock [--node <name>]`, run from inside the audited repository.

| Exit | Meaning |
|---|---|
| 0 | audited, or a live run already holds the lock (`previous run in progress …; nothing to do`) |
| 1 | a stale lock, an invalid run (a HIT), or a failure |
| 2 | usage, not inside a repository, an unknown test compute node, or `--node` that is not the node this host resolves |

The test compute node is the one the test abstract node resolves from `TEST_COMPUTE_NODE` ([test-abstract-node.md](test-abstract-node.md)); `--node` only asserts it. `--dry-run` does everything but publish. `--file-timeout` sets `RUN_ALL_TIMEOUT_SECONDS` (default 900).

## Where state lives

`<RUN_ALL_CACHE_DIR, default $HOME/.claude/run-all>/test-debt-audit/<node>/`, one directory per test compute node (a node name must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`):

| Path | Content |
|---|---|
| `last-ok.tsv` | `kind<TAB>path<TAB>sha`: the last audit that saw the path clean (xfail: PASS; heavy: measured and not HARD) |
| `last-run` | the sha of the last valid audit |
| `durations/` | this node's own duration ledger (`RUN_ALL_DUR_DIR`), so the audit's measurements never mix with sessions'. Lanes stay under `RUN_ALL_CACHE_DIR`, so the host-wide lane cap is shared with sessions |
| `lock` | `{pid, startedAt}` of the running audit |
| `checkout/` | the linked worktree the suite runs in |
| `logs/` | the re-runs' markers and result directories, rebuilt each run |

The state is local to the host. Keeping it on a test compute node that does not persist between runs belongs to #3209.

**Lock**: a live holder means "running" and the new run exits 0. A dead holder is stale: it is never taken over, the run exits 1, and only `--release-lock` removes it (refused while the holder lives), so a crashed run is looked at before the next one.

**Checkout**: `git fetch origin`, the default branch from `refs/remotes/origin/HEAD`, then `checkout/` detached at that sha and `git clean -fdx`. Before every clean the audit checks that the directory's real path is the state checkout, that its git common dir is the audited repository's, and that it is not the main worktree, so a clean never reaches another tree.

## One run

1. The whole suite once, through `runSuite` (`tests/run-all.sh --all`, 6 h watchdog). The run reads the checkout's committed ledger, so already pinned failures report as `XFAIL`.
2. A column-0 `HIT:` line makes the run invalid: the HIT lines are printed with the checkout, repository and state paths replaced by `<dir>`, the exit is 1, and neither the ledger nor the state changes.
3. Each FAIL that did not time out is re-run once through `runFile`, so a failure is pinned only when it reproduces.
4. The xfail, heavy and long judgments below build the next ledger; it is validated and printed as a diff (`test debt ledger diff (test compute node <node>, <sha>):`, then `- row` / `+ row`, or `(no change)`).
5. Unless `--dry-run`, it is published; then `last-ok.tsv` and `last-run` are written.

Output names only repository-relative paths, never a host name or an absolute path.

## Judgments

Each judgment replaces this node's entries of its kind; other nodes' rows stay. An unchanged result leaves the ledger untouched.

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

## Attribution

A row's `range` is `<from12>..<to12>` or `baseline`:

- xfail: from the path's `last-ok.tsv` sha, else from `last-run`, else `baseline` (the first audit cannot tell).
- heavy: from the path's `last-ok.tsv` sha; otherwise it waits until the samples reach the minimum and then takes `baseline`.
- long: `git log --follow` newest first to the first commit still within HARD, up to HEAD; a file over HARD since its creation takes its creation commit; a walk over 500 commits gives `baseline`.

`prs` lists the references of the range's `git log --first-parent` commits: `(#N)` in a subject (GitHub) and `See merge request <path>!N` in a body (GitLab). With no reference it is the short sha of the oldest commit; `baseline` gives `-`. Only git is read, never a forge API.

**Grouping**: new pins of one run whose failure text matches (sha256 of the normalized `fail-details.tsv` body, the run-tests baseline normalizer) and that share a range get one `g-<12 hex>` group, so one cause reads as one item; a lone pin keeps `-`.

## Publishing

The ledger is the only file the audit commits: fetch the base branch, detach at `origin/<base>`, write the ledger, and commit it alone as `test debt ledger: audit of test compute node <node>`. It is pushed to `audit-test-debt/<node>` with `--force-with-lease=<branch>:<remote sha>`, never to the base branch.
An open PR for that branch is reused (its content is updated by the push), so repeated audits never open duplicates; otherwise one is created through the forge (`openPullRequestForBranch` / `createPullRequest` in `hooks/lib/forge/`). A forge with no means to open one gets the branch pushed and the message `open the PR by hand`. A merge is always a human's.
