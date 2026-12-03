# Test Runner Parallelism

How `tests/run-all.sh` runs the suite in parallel, and why each part is shaped the
way it is. What/Why only — the operator-facing surface reference lives in
`skills/run-tests/SKILL.md`, and the authoring rules for test files live in
`skills/_shared/test-design.md`.

## 1. Why this exists

A full sequential run of the suite takes roughly **56 minutes**. That number is the
whole motivation. At that length the full suite stops being something a session
runs and becomes something a session avoids, so regressions are found late — by the
commit gate, or by a later session, or not at all.

Almost every test in the corpus is I/O-bound rather than CPU-bound: it shells out,
writes into a `mktemp` sandbox, and waits. Wall time is therefore dominated by
latency that overlaps well, which is exactly the shape parallelism helps.

Two things had to survive the change, because the rest of the toolchain depends on
them:

- **The contract line.** `hooks/workflow-run-tests.js` reads the runner's stdout as
  a whole and requires *exactly one* `RUN_CONTRACT:` match with nothing but
  whitespace after it; `bin/worker-dispatch/workers/test-runner.js` concatenates
  stdout and stderr before parsing. If a second contract-shaped line ever appears,
  the commit gate stops being able to mark `run_tests` complete — silently.
- **Byte-identical stdout.** The stdout of `-j 8` must equal the stdout of `-j 1`,
  so that a failure is read the same way regardless of how the run was scheduled.

## 2. The slot scheduler

The scheduler lives inside `tests/run-all.sh` itself rather than delegating fan-out
to an external dispatcher. That choice was made on the contract invariant: with an
in-process scheduler, PASS/FAIL/SKIP tallying stays in the parent's variable space,
so "only the parent ever emits the contract line" is a structural consequence rather
than a rule someone has to remember. The rejected alternative — re-entrant worker
dispatch — would have had to touch both the emitter-identification logic and the
one-contract-line rule downstream, and breaking those fails *quietly*. Shell
compatibility problems, by contrast, fail loudly at startup. Prefer the visible
failure.

All three entry paths (`--all`, an explicit glob, and the default selection) build
one ordered list and feed the same scheduler (CPR-UNV). The list is never reordered.

Each job runs as a background subshell whose stdout and stderr go to separate files
in a `mktemp -d` work directory, and which writes its own exit code to `<i>.rc` via
an atomic `mv`. That `.rc` file — not a liveness check — is the single source of
truth for "this job finished". Liveness probing (`kill -0`) is deliberately not
used: an exited-but-unreaped child is a zombie that `kill -0` still succeeds on, so
it is simply the wrong predicate.

Every launched test inherits `WORKFLOW_STATE_DIR` and `WORKFLOW_PLANS_DIR` pinned to fresh
subdirectories of that work directory, overriding any caller value, so a test that pins neither or
only one cannot write live state; `bin/run-tests-baseline` does the equivalent for base re-runs.

Output is replayed through a **submission-order cursor**: the parent advances
`next_print` and flushes job *i*'s captured streams only when job *i* has completed,
then prints the `PASS:` / `SKIP:` / `FAIL:` summary line. Because only the parent
ever writes to the real stdout, interleaving is structurally impossible rather than
merely unlikely, and the byte-for-byte equality with `-j 1` follows.

The scheduler makes no busy-wait and starts no resident background process — no
progress ticker, no background deadline watcher. Every wait is a blocking `wait`.
The one exception is the host-lane heartbeat (`test-host-lanes.md`): it runs only
while this run holds lanes, keeps no fd open to the parent, and is stopped by
`cleanup_all` on every exit path.

**Reaping and cleanup.** `set -m` is enabled just before the scheduler so each job
becomes its own process-group leader, which lets an abort kill a job's whole
descendant tree with `kill -- -<pgid>`; whether job control actually engaged is
*observed* (`case $- in *m*)`) rather than assumed. On abort, `cleanup_all` performs
a bounded escalation — TERM, one fixed `sleep 1`, then unconditional KILL — with no
`wait` and no liveness polling, so it cannot itself hang. It runs at most once per
process and only on the abort paths.

## 3. The serial lane

Some tests cannot share the machine with anything else. The runner never guesses
which ones: a test **declares** it.

    # Serial: <reason>

The declaration is written immediately after the `# Tags:` line, inside the first 10
lines. That position is not cosmetic — `bin/check-table-driven.sh` and
`tests/skills/feature-689-frontmatter-convention.sh` both search only `head -10`, so the
line must not push `# Tests:` or `# Tags:` out of that window. The runner reads the
same window: the first `headerMaxLines` (10) lines of the test language registry
(`test-language-registry.md`), so writer and reader share one number. The writer rule
is enforced by
`tests/tests/feature-1832-run-all-parallel/h-serial-header-convention.sh`.

When the cursor reaches a declared file the runner raises a **serial barrier**: it
announces the drain on stderr, reaps until zero jobs are in flight, replays
everything not yet printed, announces the file by name, runs that one file alone
through the same launch path, replays it, and then resumes parallel submission. The
list order is preserved throughout.

Authoring guidance and the canonical reason phrasings are in
`skills/_shared/test-design.md`; this document does not repeat them (CPR-SSOT).

### How the initial inventory was built

The first population of the serial lane was a one-time, three-layer exercise, and
the scripts were deliberately **not** committed — a permanent serial-detection
scanner is a non-goal, because it would drift into a second, competing source of
truth alongside the header itself.

- **Layer 1 — static detection.** A high-precision scan for shared-state hazards.
- **Layer 2 — measured real-tree contamination.** A sequential full run taking a
  `git status --porcelain` plus untracked-file snapshot before and after every test;
  anything that moved the working tree was declared serial. This is behavioural, so
  it is blind to neither quoting style nor helper indirection.
- **Layer 3 — measured order dependency.** Full sequential runs in forward and
  reverse order; any test whose verdict differed between them was declared serial.
  Two further `-j auto` full runs caught verdict flakiness.

When in doubt, the call goes to the serial side.

### Accepted Tradeoff

> Serial-lane static detection is deliberately limited to three high-precision axes.
> The fixed-ports and execution-order-dependency axes are **not** added: the full
> audit flags 114–225 files at roughly a 90% false-positive rate, and over-wide
> serial classification would cancel the parallelism gain this change exists to
> deliver. Residual risk is carried by human review plus the empirical layers.

## 4. Operator surfaces

| Surface | Accepted forms | Purpose |
|---|---|---|
| `-j` | `-j <N>`, `-j auto`, `--jobs <N>`, `--jobs=<N>` | Max jobs per run. `-j 1` is the retreat to the previous sequential behaviour; `-j auto` defers to the next layer. |
| `TEST_MAX_JOBS_PER_RUN` | Integer 1-1024 or `auto`, in the environment or `.env` | Same limit without a flag. |
| `TEST_MAX_JOBS_PER_HOST` | Integer 1-1024, in the environment or `.env` | Limit shared by every run on the host (`test-host-lanes.md`). |
| `AUTO_CONFIG_TEST_MAX_JOBS` | `on` (default) or `off`, in the environment or `.env` | Automatic max jobs per host and load scale-in, or fully manual. |
| `--deadline` | `--deadline <secs>`, `--deadline=<secs>`, `RUN_ALL_DEADLINE` | Whole-run wall-clock ceiling. |
| `RUN_ALL_PROGRESS` | `off` | Suppresses the stderr progress lines. |
| `RUN_ALL_REAP` | `auto` (default), `waitn`, `fifo` | Selects the slot-reaping mechanism. |
| `--print-plan` | — | Prints the plan and exits 0 without running anything. |

**Two limits bound the width.** The **max jobs per run** is what one invocation asks
for: `-j` > environment > `.env`. `-j auto` or the value `auto` passes to the next
layer, an empty environment value counts as unset, and an empty or `auto` result means
no per-run cap in both modes: the **run-all per-run lane cap** (inside it, slow start decides the current width) is then the
effective limit. The **max jobs per host** caps all runs on the machine together
through the host lane lease; its resolution order, the run-all per-run lane cap, slow start, the lease and the
`TEST_LANES*` knobs are owned by `test-host-lanes.md` ("Resolution order of max jobs
per host").

**Why both limits have a persistent `.env` layer.** The right width is a property of
the machine — its disk, its scanner, how many sessions it hosts — so it belongs in a
per-host setting rather than retyped on every call. The layer is read through
`bin/get-config-var`, the resolver every other knob uses (CPR-SSOT), never by a
private parser. The order stays fixed and visible: a run without `-j <N>` prints
`max jobs per run: N (.env|default)`, and the lanes line names the host limit's
source, so "where did this width come from" is answered on stderr. An invalid
per-run value from any layer produces one stderr line and **exit 2**, never a
contract line; an invalid host value only skips its layer with one fixed notice
that never echoes the value.

**Why the runner defaults to `-j auto` rather than requiring a flag.** The official
path into the suite is `/run-tests` → worker dispatch, and
`bin/worker-dispatch/spawn.js` builds a child environment from a fixed
`CHILD_ENV_ALLOWLIST` that contains no `RUN_ALL_*` entries. Any design where the
speedup depended on passing a new env var or a new payload field would therefore be
unreachable from the path that actually matters. Resolution is instead entirely
internal to `tests/run-all.sh`, and its only external inputs — the repository's
`.env` and the measured record under `$HOME/.claude/run-all` — are reachable from
the worker: `bin/get-config-var` locates `.env` from the repository itself, and `HOME` and
`USERPROFILE` *are* on the allowlist. A per-host `.env` value therefore takes effect
on the official path without a flag or a payload field.

**`--deadline` and why it exists.** `spawnSync` in the dispatcher passes a timeout
but no `detached` and no `killSignal`. On win32, libuv maps the default SIGTERM to
`TerminateProcess`, so bash's `trap` never runs and the descendants outlive the
parent. A trap cannot fix a problem that consists of traps not running, and a
post-mortem `taskkill /F /T` is unreliable in principle (the root is already dead, so
the PPID chain it walks is stale) and would require widening the dispatcher's
`EXTERNAL_COMMANDS` allowlist for every worker. So the runner folds itself up from
the inside instead: the worker derives `--deadline max(30, timeout_seconds − 5)` and
the runner checks the clock at two points — after each reap and before each launch.
On trip it prints one stderr line, runs `cleanup_all`, and **exits 3 emitting
neither a `Results:` line nor a `RUN_CONTRACT:` line**, because a partial run must
never present itself as a verdict. Downstream this is safe by construction: the hook
demotes `run_tests` to `pending` on a missing contract, and the worker renders it as
`status: fail` with `runContract: null`.

**Why `RUN_ALL_REAP` is user-visible at all.** `wait -n` does not exist before bash
4.3, so `auto` picks `waitn` at 4.3+ and the `fifo` path otherwise. The env var
exists so the fallback path can be exercised from any host — a portability fallback
that only runs on machines nobody develops on is a fallback nobody has tested.

## 5. Calibration, and the logical CPU count ceiling

The **calibration knee** is **measured**, never derived from the CPU core count. Core
count answers "how many things can compute at once", but this corpus is I/O-bound:
throughput is governed by filesystem latency, antivirus scanning, and process-spawn
cost, and on a Windows host with real-time scanning enabled the knee sits nowhere near
`nproc`. The **logical CPU count** is used for two things only: it is the ceiling of
max jobs per host (a measurement above it would only add contention), and it bounds the
calibration widths (below). A fixed ladder topping out at 16 once capped a 20-core
host; deriving the ladder from the count removed that artificial ceiling without
guessing the knee.

The knee is **measured once, deliberately, by a separate tool** —
`bin/calibrate-test-parallelism.sh` — and recorded as the `measured` layer of the
max jobs per host (Section 4). Only the host limit reads the record, and only in mode
`on`; the per-run width never does, so a stale or missing record can change how many
lanes the host offers, never what a run asks for.

The hard rule is that a **normal run never falls through into measurement**
(invariant 4). The runner holds the calibrator's name only as a hint string in a
message; there is no code path from `run-all.sh` to the calibrator. A test run that
silently turned into a two-hour benchmark would be a far worse failure than a
slightly suboptimal `-j`.

Two paths surface calibration: the runner's hint (the whole command) and the /run-tests
consent dialog (`skills/run-tests` RNT-6a). Only an explicit "calibrate now" starts it, and
`run-all.sh` still has no path to the calibrator, so invariant 4 holds. The load sample
taken during a run (`test-host-lanes.md`) is not a calibration and writes no record.
There is no "never ask again" choice: `AUTO_CONFIG_TEST_MAX_JOBS=off` is the way to stop
the offer, and a leftover `calibration-never-ask.conf` is never read.
Choosing "calibrate now" prints the calibrator's `--dry-run` estimate before measuring.

**The sample.** The calibrator measures only with `RUN_CALIBRATION=1` (exit 77
otherwise) and sets `TEST_LANES=off` so its own runs are not narrowed. The population
is the parallel-lane rows of `--print-plan -j 1 --all`. Tests are picked by their
recorded duration (Section 6), not by position: `n = 3 × the widest width` tests
whose duration lies inside `--band` (default 5:10 seconds), taken by an even stride
over the candidates, plus a reserve of `ceil(n/4)` for replacements. Equal-length tests make the width, not one long test,
decide the wall time. When the ledger has too few candidates, a **probe** times up to
8× the shortfall of unrecorded tests, chosen by an even stride, in runs of the
narrowest width with a deadline of the band's upper end + 2 s, and stops as soon as
enough land in the band; probe results are never saved. A sample is accepted only if
its total is at least `longest × widest width` — otherwise the widest width could
not be filled and would measure the longest test, not throughput (`infeasible-sample`).

**The ladder.** Widths default to a series derived from the logical CPU count: the base
series `4 6 8 12 16 24 32 …` below the count, then the count itself (20 gives
`4 6 8 12 16 20`), dropping a width within a quarter of the count and using every width
up to a count below 4; an unknown count falls back to `4 6 8 12 16`. An explicit
`--jobs-list` is kept as given but refused (exit 2) above the count. When the sample
cannot fill the widest derived width — too few candidates, an infeasible sample, or an
estimate over `--time-limit` — the widest width is dropped one at a time and the sample
size recomputed, with one `widths narrowed from X to Y` line; an explicit list is never
narrowed. Each width's wall time is predicted
as `P(W) = max(ceil(sum/W), longest)`, and every child run gets the deadline
`D = 2·P(narrowest) + 30` seconds. A discarded warmup pass (so filesystem and scanner
warm-up lands outside the measured region) precedes three repeats in crossing order —
odd ascending, even descending — so drift cancels instead of accruing to one end.
Before every child the calibrator checks `elapsed + D` against `--time-limit`
(default 90 minutes) and stops with `time-limit` rather than overrunning it. After
each measured run it parses the runner's stderr `start` lines (never the verdict
lines): when `j=` differs from the requested width or the in-flight peak never
reaches it, that width was not really measured (`width-not-honoured`). Runner exits
0, 1 and 3 are accepted; anything else is `run-failed`.

**Overruns.** A test that alone outweighs its share — `secs × widest > sample total`
in a completed run, or launched but never recorded in a run that hit the deadline
(exit 3) — would make the widest width measure that one test. It is swapped for the
head of the reserve and the ladder restarts from warmup. Three revisions are allowed
(`revisions-exhausted`); an empty reserve ends with `reserve-exhausted`.

**Two areas.** Every child run gets its own throwaway `RUN_ALL_CACHE_DIR`, so a
measurement neither reads nor writes the real ledger, lanes, or record. The real
area is used for three things only: refusing to start while another lane holder is
alive or foreign (`lanes-busy`), reading the ledger for the sample, and the publish.

**Selection and publish.** Each width is aggregated by **median** wall time; the
chosen value is the smallest width reaching 95% of peak throughput. A stability gate
refuses to write — stderr reason, exit 1 — when max/min across repeats exceeds 1.5×.
An unstable measurement is worse than no measurement, because it would be trusted.
A structural failure prints `calibrate: inconclusive: <token>` and exits 5 with
nothing written; the tokens are `plan-unavailable`, `too-few-candidates`,
`infeasible-sample`, `lanes-busy`, `width-not-honoured`, `run-failed`,
`reserve-exhausted`, `revisions-exhausted`, `time-limit`. The record is staged,
verified through the reader, and only then moved into place; `--no-write` stops
after the verification. A knee at the widest width is explained by `width_limit`: at the
logical CPU count it is the ceiling and nothing is suggested; a corpus-narrowed ladder
says the knee may be higher once more tests have ledger durations; only an explicit
`--jobs-list` suggests a wider list.
`--print` shows `max_jobs_per_host`, `os` and `measured_at`, plus the OS advice below.

**The record is untrusted input.** It is the one parallelism input read from outside
the repository, so `bin/lib/run-all-parallelism.sh` parses it without `source`,
without `eval`, and without `.` — a `read -r` loop plus `case` glob matching that
never expands a value and never does arithmetic on an unvalidated token. Schema 3
allows exactly ten keys (`schema`, `host_id`, `os`, `max_jobs_per_host`, `measured_at`,
`sample_size`, `repeat`, `logical_cpu_count`, `max_width_measured`, `width_limit`);
an unknown key, a duplicate key, a missing key, or an out-of-class value invalidates
the whole file. `width_limit` says what set the widest measured width: `logical-cpu-count`,
`candidates`, `sample`, `time-limit`, `jobs-list` or `unknown-cpu-count`. A schema 2
record (the first seven keys) is still accepted, read as legacy, and advises a new
calibration; this carry-over is temporary and marked in the code. Injection payloads
are rejected as data.

Failure is reported as exactly one **fixed enum token** (`missing`, `unreadable`,
`malformed`, `unknown-key`, `duplicate-key`, `schema-mismatch`, `host-mismatch`,
`bad-os`, `bad-max-jobs-per-host`) and the host limit falls to the default 4. A
record from before schema 2 is `schema-mismatch`. The calibration knee is stored as is
in `max_jobs_per_host`; the one lane kept for find-tests is not added. Fixed tokens matter for two
reasons: they keep untrusted file content out of the runner's own output, and they
keep that output structurally incapable of resembling a contract line.

**Why the corpus-size bucket was dropped.** The previous record also had to match
`floor(log2(corpus size))`. That keyed a host property to a repository property: the
knee is set by disk, scanner and process-spawn cost, which do not move when tests
are added, yet a valid measurement was thrown away each time the corpus crossed a
power of two. The record now describes the host only, and `jobs=` in
`--print-plan` is the width after the host rule — what a lease would ask for — with
a stderr `plan:` note ending "a live lease may grant fewer", because a plan cannot
know what other sessions hold.

**OS version drift advises, never invalidates.** `os` is `<family>/<version>` (on
Windows the version and build from `uname -s`; elsewhere `uname -r`). When it
differs from the current host the value is still used, and the lanes line, the plan
note and the status line add `measured on X, now Y; re-run
RUN_CALIBRATION=1 bash bin/calibrate-test-parallelism.sh`. An update rarely moves the
knee far; falling to the default would be a larger error than a slightly stale
measurement. `os` is the
only record value ever displayed, and only after its shape check.

**Host identity.** `host_id` is `<family>|<arch>|<digest-of-hostname>` and is
**compared, never displayed** — the hostname is digested so that no machine name,
user name, or filesystem path can reach a file in a public repo. The family is
`Windows` for every `*_NT-*` kernel name: MINGW64, MSYS and other launch paths of one
machine report different `uname -s` strings with the version embedded, so keying on
the raw string split one host into several and re-keyed it on every update. Other
systems use the raw `uname -s`. `run_all_host_id_compose` is the one owner of the
format, and the duration ledger's host token is a digest of the same id.

## 6. Historical duration ledger and LPT ordering

Submission order inside the parallel lane is Longest-Processing-Time-first (LPT):
the slowest tests start first, so they run alongside everything else instead of
being the lone straggler that decides the wall-clock floor at the end of a run.
LPT needs a duration to sort by, so the runner keeps a small cross-run ledger of
its own — `bin/lib/run-all-durations.sh`, sourced only after
`bin/lib/run-all-parallelism.sh` (it reuses that library's host/repo identity
helpers) and only best-effort: any failure to load, read, or write the ledger
degrades to the pre-existing glob order, never to an error.

**Keying and identity.** Every test file resolves to a repo-relative key (or a
bare basename when it falls outside `TESTS_DIR`); a byte class that would break
the on-disk record format (`|`, TAB, CR) rejects the key outright rather than
mangling it. Segments are namespaced by a 16-character host token and a
16-character repo id, both digests — never the hostname or the repo path — so
records from a different machine or a different checkout of a same-named repo
can never be misread as this one's history, mirroring the measured record's
own host-digest discipline (Section 5).

Segments are named `dur.3.<host-token>.<stamp>-<pid>.log`; the schema in the name
lets a reader pass over other formats unread. Schema 2 replaced 1 when the Windows
host identity changed (Section 5); schema 3 added the file result to each line (#2932). The first line of a segment is an attribute line,
`#os <family>/<version>`, written at creation; readers skip `#` lines, so it records
which OS version produced the durations without splitting history by version.

**Time-limited carry-over.** `bin/lib/run-all-ledger-migrate.sh` exists only so
records written before #2079 are not orphaned, and is deleted in a follow-up once no
host holds them; without it, old files simply go unread. It is a thin layer over
consolidation (below): it only hands legacy files to the round as extra input — on
Windows every `dur.1.*` token (any launch path, any version), elsewhere only the
current token's, as a pure format change. A Windows token this build would have
produced carries the current attribute, any other `<family>/unknown-migrated`.
Legacy files touched within the last 60 minutes are left to a pre-#2079 writer that
may still be appending; each taken file is renamed to `.migrating` and re-checked by
`cksum` before deletion, so a crash loses nothing. The baseline ledger is carried
into `v2.` segments the same way, under the same `.ledger.lock`. The calibrator
never migrates. Schema-2 segments of the current token (open, closed, consolidating and base alike) are taken the same way after the same 60-minute window, their attribute read from each file's `#os` line; their 3-field lines (and those carried from `dur.1`) are read as 5-field lines with verdict and termination `?`, and only in taken files, never in a live `dur.3` segment.

**Read path (before the sort).** For every test in the plan, `init_tiers`
looks up its key's most recent duration across the newest
`RUN_ALL_DUR_MAX_SEGMENTS_READ` segment files and buckets it into a tier —
`floor(log2(seconds))`, coarse on purpose: small timing noise should not
reshuffle the plan. A key
with no history gets the sentinel `UNMEASURED` tier. `sort_work_lpt` then
bucket-sorts the parallel-lane slots unmeasured-first, then longest-tier-first,
stable within a tier — so a ledger with no history yet reproduces the original
glob order exactly, and the ordering only ever affects the parallel lane: the
serial lane's positions are pinned before the sort runs, because the barrier
semantics in Section 3 are positional.

**Write path (after each test).** Each job now measures its own wall time
(`$SECONDS` before and after the child, in `launch`) and writes it to `<i>.dur`
*before* `<i>.rc` — `.rc` stays the sole completion signal (Section 2), so a
harvest that observes `.rc` always finds a finished `.dur` beside it. On
harvest, `ledger_record` lazily creates this process's own segment file on the
first completed test (a run that executes nothing leaves no ledger behind) and
appends one `<repo_id>|<seconds>|<verdict>|<termination>|<key>` line — the file result of [test-result-contract.md](test-result-contract.md), an invalid token written as `?`, the key everything after the fourth `|`; one awk parser, `RUN_ALL_DUR_AWK_PARSE`, splits it for every reader. Segments are one-per-writer-process
and append-only — never rewritten in place — so concurrent `run-all` invocations
(nested suites, parallel sessions) cannot corrupt each other's history.

**Retention.** Each writer start runs one consolidation round. Its inputs are closed
segments (renamed `.closed.log` by `cleanup_all` on exit), **abandoned segments** (no mark
and untouched for 6 hours, `RUN_ALL_DUR_ABANDON_MIN`, longer than any observed run), and the existing base segments.
They fold into one base segment per OS attribute, keeping the newest `RUN_ALL_DUR_KEEP_PER_SERIES` (5) records by provenance per (repo, key, verdict, termination) — within one provenance the last line wins — so a long run that closes late cannot overwrite newer
results, and the heavy test judgment has samples for a median. A base over `RUN_ALL_DUR_BASE_MAX_RECORDS` (40000) records drops the oldest provenance first, leaving room under the reader's `RUN_ALL_DUR_MAX_RECORDS` for raw segments.
A record not measured in 30 days (`RUN_ALL_DUR_RETENTION_DAYS`, counted from
its provenance stamp, carried on `#run` lines) is an **expired record**: consolidation does not write it. A `mkdir` lock
`.ledger.lock` (stale after 10 minutes; a round takes seconds) admits one round, and a
loser does nothing. A round publishes new bases before deleting any input and deletes
only inputs still byte-identical to what it read, so an interrupted round converges on
the next one. `RUN_ALL_DUR_MAX_SEGMENTS_READ` (64) must exceed open + abandoned + base
segments, so the read window never misses a live record.

**Why this is safe to bolt onto an already-deterministic scheduler.** The
byte-identical-stdout invariant (Section 1) constrains *output*, not
*submission order* — LPT only changes which slot a test lands in among the
parallel lane, never what it prints or how the contract line is assembled.
`--print-plan` reports the resolved tier per test so a reordering is auditable
before a real run commits to it.

## 7. Contract-line neutralization

A child test may legitimately print a line that looks like a contract line — some
tests exist precisely to exercise the contract parser. Under the old sequential
runner such a line was already a latent hazard; under replay it is guaranteed to
reach the parent's stdout. Since the downstream parsers require *exactly one* match,
one such line is enough to break the commit gate.

Replay therefore never uses `cat`: both the stdout and the stderr replay (the worker
concatenates the two before parsing) go through `neutralize_stream`, which prefixes
`[run-all:neutralized] ` onto every result-shaped line. The matched line set and its
owner: [test-result-contract.md](test-result-contract.md) §Neutralization of child output.

- Only a prefix is added; the original bytes remain behind it, so a run stays
  auditable with `grep -n 'run-all:neutralized'`.
- Only bytes replayed *after* the child exited are rewritten, so no child's own
  assertions change; only tests that run `run-all` as a child and count its lines see it.
- A file with no trailing newline gains one and NUL bytes are not covered, uniformly
  at every `-j`, so determinism is preserved.

## 8. Known residual risks

- **A single hung bash test occupies a slot until `--deadline`.** Pester, pytest and
  js files are killed at their registry `timeoutSeconds` (180 s) and reported
  `TIMEOUT:`; bash has no per-test limit (deferred to #2557), so the mitigations are the stderr
  progress lines (which name the occupying file) and the whole-run `--deadline`.
- **Windows worker timeout, fully in-flight hang.** `--deadline` covers "the suite is
  merely slower than the budget". The one uncovered case is every in-flight job
  hanging at once so that the reap never returns, at which point `spawnSync`'s
  timeout terminates the parent bash without a trap.
- **Exit 2 and exit 3 are new.** Both are safe downstream: any non-zero exit demotes
  `run_tests` to `pending`, and via the worker both surface as `status: fail` with a
  null contract.
- **Exit 4 — no host test lane freed within the wait cap.** Same downstream shape as
  exit 3: one stderr line, no `Results:` and no `RUN_CONTRACT:` line
  (`test-host-lanes.md`).
- **Exit 5 — the test language registry is unreadable.** The runner cannot tell which
  files are tests, so it stops before scheduling with one stderr line naming the loader
  (`RUN_ALL_REGISTRY_LIB` overrides its path); same downstream shape as exit 3.

## 8a. Files the runner recognizes but does not run

Which files are unsupported is owned by `test-language-registry.md` ("Unsupported
files"); such a file never enters the work list. run-all prints its `UNSUPPORTED:` line
after the last result line, counts it toward nothing, and omits it under `--print-plan`.
When every named file is unsupported the contract reads `EXECUTED=0` and run-all exits 77;
`isContractTrusted` rejects it — the same outcome as a pattern that matched nothing.

A suite file whose suite root is missing still reaches the launcher; run-all counts that
not-launched 78 as `UNSUPPORTED`, while a 78 with `RUN_ALL_EXEC_LAUNCHED=1` came from the
test itself and is a FAIL. A launcher that could not set a test up at all (rc 2) is a FAIL
too, so the run exits non-zero. The full exit-code / state table, the result directory and
every report line: [test-result-contract.md](test-result-contract.md).

## 9. Where things live

| Path | Role |
|---|---|
| `tests/run-all.sh` | Scheduler, argument surface, serial barrier, progress, `--print-plan`, `--deadline`, replay, process-group reaping, bounded abort, max-jobs-per-run resolution, LPT sort, duration measurement |
| `bin/lib/run-all-parallelism.sh` | SSOT for the measured record's schema and non-evaluating parser, host identity, OS attribute, and both limits' `.env` lookup; sourced, never executed |
| `bin/lib/run-all-durations.sh` | SSOT for the per-test duration ledger schema, key/tier computation, and the append-only segment reader/writer; sourced, never executed |
| `bin/lib/run-all-launch.sh` | Per-file launch as the matched registry entry's `launch` says (`test-language-registry.md`), and the per-run state-dir pin; sourced, never executed |
| `bin/lib/run-all-classify.sh`, `bin/lib/run-all-report.sh`, `bin/lib/run-all-pin.sh`, `bin/lib/timed-exec.sh` | Unit state, report lines and `neutralize_stream`, test debt ledger pins, per-file timeout ([test-result-contract.md](test-result-contract.md)); sourced, never executed |
| `bin/lib/run-all-ledger-migrate.sh` | Time-limited carry-over of pre-#2079 duration and baseline segments; sourced, never executed |
| `bin/calibrate-test-parallelism.sh` | The measurement tool (modules in `bin/calibrate-test-parallelism/`); unreachable from a normal run |
| `bin/lib/test-host-lanes.sh` | Max jobs per host, the host width rule, and the lane lease shared with `bin/find-tests-for-source.sh`; sourced, never executed. Its siblings `test-host-lanes-share.sh`, `test-host-alloc.sh`, `test-host-load.sh` and `test-host-load-probe.sh` hold the run-all per-run lane cap, slow start, the memory limit and load scale-in (`test-host-lanes.md`) |
| `bin/test-lanes-status.sh` | Read-only listing of who holds which lane |
| `bin/worker-dispatch/workers/test-runner.js` | Prepends `--deadline` and `-j` when building the runner argv; starts the run through the test abstract node ([test-abstract-node.md](test-abstract-node.md)) |
| `tests/tests/feature-1832-run-all-parallel/` | The suite covering every invariant above |
| `skills/_shared/test-design.md` | Author-facing `# Serial:` rules |
| `skills/run-tests/SKILL.md` | Operator-facing `/run-tests` procedure and payload rules |

## 9. Corollary: per-test-file spawn discipline

§1 established that the corpus is I/O/process-generation-bound, not CPU-bound, at the
runner level. The same argument applies inside a single test file's own process-spawn
budget: a dispatcher-plus-cases suite can independently multiply its own wall-clock by
orders of magnitude regardless of `-j`. Three criteria decide whether a given test file
is subject to this:

1. The shell library under test must not be re-sourced once per assertion/case —
   sourcing forks and re-parses on every call.
2. Fixture git repositories must not be created once per test case — `git init` and its
   companion setup calls must be confined to a fixture helper the case files call
   through, never issued directly by each case.
3. Both are mechanically observable, not a matter of taste: counting per-call helper
   invocations (e.g. `dirname`) and counting `git init` occurrences across a run
   distinguishes a per-suite/per-helper-call cost from a per-case one.
