# QCD-KPI

The agents workflow is judged by ten QCD-KPI agreed in #3218 for quality, delivery and cost; set v2 adds an observation-only cost row (#2020), set v3 renames them all (#3328), set v4 adds C-RCT, another observation-only cost row (#3333), and set v5 adds C-WPS, a cost row that warns when the prompt files grow (#3331).
Without standing measurement nobody notices when one gets worse, and nobody knows who acts or when.
This document owns how a QCD-KPI is defined, measured, judged, recorded and delivered to the PM sessions (#3228).
The duties PML2 follows when a HARD line breaks live in `skills/_shared/pm-supervisor-duties.md` (`## PM session`); this document does not repeat them.
[qcd-kpi/daily-series.md](qcd-kpi/daily-series.md) owns the day-by-day series, spike detection and the trend view.
`skills/qcd-kpi-report/SKILL.md` gives PML2 a daily report at `QCD_KPI_REPORT_TIME`; the PML2 `### Session start` duty registers it, so a restart or compaction registers it again after a `CronCreate` entry ends with Claude or expires.

## Flow

| Stage | Who | Reads | Writes |
|---|---|---|---|
| Measure | `bin/qcd-kpi measure`, run nightly by `bin/nightly-jobs` | QCD-KPI set, sources, `.env` | QCD-KPI ledger |
| Deliver | PM injection at SessionStart, PostCompact and the periodic re-injection | QCD-KPI ledger only | `additionalContext` of a PM session |
| Act | PML2 and the owning PM | the injected QCD-KPI block | `bin/peer-msg` (`bin/pm-notify` carries only workflow-session notification points) |

Every QCD-KPI of the shipped sets is measured by the nightly job, never by a hook: a hook misses sessions that never reach session close, and with `AUTO_MERGE_PR=off` a human merges on the web, so no local hook sees the merge.
Hooks only read the QCD-KPI ledger, which keeps PostCompact inside its 5000 ms deadline.
A PM never runs `bin/qcd-kpi`.

## QCD-KPI set

A QCD-KPI set is a versioned JSON file `bin/lib/qcd-kpi/sets/v<N>.json` with `version`, `adopted_at` and `kpis`.
`bin/qcd-kpi` measures with the newest shipped version.
Adding a QCD-KPI takes a new set version and, when needed, a new source in the registry; the judge and the injection stay untouched, and a source keeps what its next run needs in the row's `track`.

| Field | Meaning |
|---|---|
| `id` | Stable id, `<Q\|C\|D>-<abbreviation>` (`D-OIS`). Never reused for another meaning |
| `title`, `unit`, `subject`, `window`, `formula` | What is measured; `unit`, `subject`, `window`, `formula` are the meaning fields |
| `method` | `deterministic` or `jev` |
| `jev_part` | Optional `{method: "jev", desc}`: the part of a deterministic row that Jev would judge |
| `cadence` | `daily` or `weekly` |
| `source`, `timeout_ms` | Name of a source in `bin/lib/qcd-kpi/sources/registry.js`; optional time limit of that source for this row, a positive integer that is no part of the meaning |
| `owner_pm` | PM id of the owning PM (a PM name can change; #3205) |
| `priority` | Order of the QCD-KPI in the injection and in the PML2 fix assignment (1 first) |
| `good` | `down` or `up`: the good direction of the value |
| `baseline` | `{mode: "fixed", value}` or `{mode: "tracking"}` (QCD-KPI baseline, below) |
| `warn`, `hard` | The two lines of the QCD-KPI threshold, each an array of terms |
| `activation` | Optional `{warn?, hard?}` condition lists (below) |

Set v1 holds the ten QCD-KPI of #3218 v3.1; set v2 keeps those ten rows unchanged and adds the median test-to-code line ratio of the merged PRs (#2020), with empty threshold lines, so it is recorded and never breaks or reaches the injection.
Set v3 changes names only: ids, titles, and the line name `soft` to `warn`. The loader reads `soft` of an older set as `warn`, and the id format is required from version 3.
`hooks/lib/qcd-kpi/rename.js` is the one table of old and new ids.
Set v4 keeps the v3 rows unchanged and adds C-RCT with empty threshold lines (see C-RCT below); the set file holds its definition. Set v5 keeps the v4 rows unchanged and adds C-WPS ([qcd-kpi/c-wps.md](qcd-kpi/c-wps.md)).

The ledger file is not rewritten: old rows are renamed as they are read, so a series continues across the rename, and `show --id` accepts an old id.
The newest set file is the only place the measured values (title, baseline, WARN/HARD terms, cadence, owner, priority) are written, and `bin/qcd-kpi show` prints the latest row of each.

C-RTT's token weights live only in its `formula` in the set file; they assume the ratio of Anthropic's standard prices, and a change of weights is a change of meaning.
The dismissal line of the user's operating rules (an open-issue count) is kept outside the QCD-KPI set; D-OIS's HARD line in the set file is set to break before it.

### Id stability

`bin/qcd-kpi` refuses to measure, writes nothing to the QCD-KPI ledger and exits 1 when a shipped set fails validation:

1. One version holds an id once.
2. An id keeps the meaning it had in every earlier version, so cross-version aggregation needs only the id.
3. An id may return after a version without it, with the same meaning.

`definition_hash` is the sha256 of the canonical JSON of the meaning fields.
It is recorded in every row and never filters an aggregation; a reader marks the point where it changes within an id's series as a definition change (`bin/qcd-kpi show`).

## Judgment

One judge (`bin/lib/qcd-kpi/judge.js`) serves every QCD-KPI.
A line (WARN or HARD) breaks when any one of its terms breaks (OR).
The boundary is strict: a value equal to the line never breaks.
One line holds at most one term of each kind, so each term has exactly one `.env` name.

| Term | Breaks when (`good=down`; `up` mirrors it) |
|---|---|
| `{kind: "abs", value}` | value > `value` |
| `{kind: "ratio", tolerance}` | value > QCD-KPI baseline × (1 + `tolerance`); `tolerance` 0 is allowed |
| `{kind: "target", value, due, shape: "deadline"}` | at or after `due`, value > `value` |
| `{kind: "target", value, due, shape: "linear", start?}` | value > the straight line from `start` (`{date, value}`, default `adopted_at` and the QCD-KPI baseline) to `value` at `due` |

A term reads the component named by its optional `on`, else the value.
A missing component never breaks the term; the reason is kept on the row.
Q-ORC uses this: its source returns the merges with an open MEDIUM-or-higher concern as the value and those with an open HIGH as `components.high`, and the HARD term carries `on: "high"`.

### QCD-KPI baseline

- `fixed`: the value written in the QCD-KPI set.
- `tracking`: restored from the newest measured row of the same id and definition_hash, then moved only in the good direction (`min` for `good=down`). With no such row, the current value becomes the QCD-KPI baseline, so the first measurement of a definition never breaks a ratio term. A finite `baseline` returned by the source of a measured row is recorded instead (C-WPS).
- Only a change of definition moves a QCD-KPI baseline in the bad direction; an id never changes definition (Id stability), so this happens only with a new id. Deleting the QCD-KPI ledger restarts tracking from the next value.

Q-XFD reads "grew since last time" as "grew above the minimum so far": once worse, its HARD line stays broken until the value returns to that minimum.

### Activation and reference lines

`activation.warn` / `activation.hard` list conditions that must all hold before that line counts.
Until then the line is still judged and recorded, with `reference: true`; the injection labels it as a reference line and PML2 takes no HARD action on it.
Conditions are evaluated at measurement time by the registry in `bin/lib/qcd-kpi/activation.js`; v1 knows only `{kind: "issue-closed", issue}`.
A failed or unknown evaluation counts as unmet (the safe side) and its reason is kept on the row.

Only Q-ORC's HARD line has a condition (the set file names the issue): it stays a reference line until the issue that clears stale open rows from the concern-ledger records Q-ORC reads closes. Its WARN line has no condition.

### WARN promotion

A WARN that stays broken is one nobody acted on.
When a non-reference WARN has been broken for more than 7 local calendar days, the row is shown as `HARD (WARN since <date>)` (`bin/lib/qcd-kpi/promote.js`).
Unmeasured rows do not end the run; an unbroken, empty or reference row, or a row of another `definition_hash`, does.
Only `measure` decides it, writing `warn: {breached, terms, reference, since, promoted}` on the row.
The run ends when the value returns inside the line, or when an `.env` override moves the WARN line.
The owning PM records a fix issue or the reason for accepting the value in an issue comment (the duty text is in `skills/_shared/pm-supervisor-duties/pml2-delta.md`).

### `.env` overrides

`QCD_<ID>_<WARN|HARD>_<ABS|RATIO|TARGET>=<number>` replaces the number of that term, with each `-` of the id written `_`: the tolerance of a ratio term, the value of an abs or target term (`QCD_D_OIS_HARD_RATIO=0.03`).
Overrides are read from the config `.env` at the agents checkout root only; `.env.local` and the process environment are not read, because the nightly run has no project context.
An empty or non-numeric value leaves the set's number in place.
An unknown `QCD_` term name is warned on stderr, with the new name when it uses an old id; set validation refuses two ids that would share a name.
`MAX_SESSIONS_PER_HOST` (default 7; read from the global `.env` only, never the process environment nor a project-local `.env`, because the limit is one per host) is the most Claude Code sessions the host runs at once; the judge does not read it. The PML2 injection derives the QCD fixer-session max from it through the session census (see Injection), and `wf-spawn` and `pm-spawn` start a session only while the same census has room for it: 1 for a workflow session, 0.25 for a PM. The injection replaces an invalid value with the default; a launch refuses it.
The census counts every live session whose `workflow_init` is complete and whose cycle is neither closed (`merge_to_main` or `final_report` complete after the last `cycle_boundary`) nor aborted by its own `workflow_aborted`, paused and WORKFLOW_OFF ones included, plus every one whose state cannot be read; a live active PM counts as 0.25. A live session with no state file counts as 1 (`unstated`), unless a reservation already stands for it.
A session with a session wait state counts as `waiting`, in neither `workflow` nor `pm` ([session-wait.md](session-wait.md#census)).
It then subtracts the session reservations no live session stands for yet (see Fixer reservations).

## Sources

A source is `measure(ctx) -> {value, components?, reason?, baseline?, track?} | {unmeasured: reason} | {empty: reason}`, where `ctx` is `{now, window, formula, gh, git, roots, env, prev, deadline}`; `prev` is the last measured row of the same definition, or null.
Each source has one deadline, the source timeout: `QCD_KPI_SOURCE_TIMEOUT_MS`, else the row's `timeout_ms`, else `DEFAULT_TIMEOUT_MS` in `bin/lib/qcd-kpi/cli.js`.
Sources call `gh` and `git` synchronously, which blocks the event loop, so each call is killed at the time left before the deadline and a source that returns after it counts as timed out.
A source that throws, hangs, times out, is unknown or returns no number becomes an `unmeasured` row with the reason, and the run goes on.
`{empty: reason}` means the source ran but the window held nothing to measure (no closed issue, no merged PR): an `empty` row with no value, not judged, and not shown by the injection unless it goes stale.

| Source | Ids | Reads |
|---|---|---|
| `gh-issues.js` | D-OIS, Q-CFR, Q-ROP, D-TTR, D-CLT | GitHub issues and merged PRs through `gh`; Q-CFR and D-TTR match issue and PR references on repo and number (`gh repo view` gives the measured repo) |
| `test-debt.js` | Q-XFD | `tests/test-debt-ledger.tsv` on `origin/main`, as left by the audit-test-debt job that completed by the previous night; with no completed audit run, or the newest one older than 30 h, Q-XFD is unmeasured |
| `merge-review.js` | Q-ORC | merged PRs → closing issues → sessions holding them (matched on repo and number; a bare `#N` is the measured repo) → `<format>-concern-ledger.txt` rows with `STATE=open`; unmatched PRs are counted in `reason` (`unmatched=<n>`) |
| `user-waits.js` | C-UWT | `bin/step-durations` user waits minus the AskUserQuestion dialogs Jev answered (`askuser-routes.jsonl`), per session, floored at 0 |
| `token-share.js` | C-RTT | usage of the main and subagent transcripts, each `message.id` once |
| `step-reentry.js` | C-RTR | review_tests segments of the workflow state, minus one, per session |
| `test-token-share.js` | C-RCT | usage of every main and subagent transcript of the host, and the launch ledger |
| `prompt-size.js` | C-WPS | the prompt files of `origin/main` at three commits, and how often the transcripts of the week load each ([qcd-kpi/c-wps.md](qcd-kpi/c-wps.md)) |

### C-RCT

A real-Claude test spends tokens in sessions of its own, which no workflow session shows; C-RCT makes that cost visible.
The launch ledger is what tells a test session from any other: the TL3 helpers append one row per launch, before the launch, and `hooks/lib/tl3-launch-ledger.js` owns its place (the process environment variable `TL3_LAUNCH_LEDGER` moves it, not a `.env` setting), its row and its reader.
A subagent transcript belongs to the session whose directory holds it.

- Measured: the token counts, from the usage the API returned, by message time, each `message.id` once at its first record.
- Assumed: the token weights, the same as C-RTT's, so the value is neither a share of raw tokens nor of the bill.
- Approximated: C-RCT comes out lower than the truth by the launches whose transcript is missing, since their tokens are in no file.

Every result carries three counts and two daily averages, in `components` when measured and in `reason` when unmeasured.
The counts are of distinct session ids over the whole window:
`test_sessions` (in the launch ledger, with usage in the window), `all_sessions` (with usage in the window) and `missing_transcripts` (launched in the window with no main transcript in the standard place; mostly a test killed from outside, or a launch that failed at once).
The averages are window totals divided by the window length in days, rounded to 2 decimals: `test_sessions_per_day` is `test_sessions` over the days, so a session that crosses midnight counts once, and `test_calls_per_day` is the API calls of those sessions over the days, one call per usage the value counts.
The PM who proposes the threshold reads these figures to judge how far the value can be trusted.
C-RCT is unmeasured when the launch ledger is missing, unreadable or empty, when its oldest row is later than the window start, or when the window holds no usage: a value covering part of the window is never given.

The Jev parts of Q-CFR (whether a candidate really fixed the PR) and Q-ROP (sampling of issues closed without a PR) are not implemented: those rows carry `jev_part: "unmeasured"`, rather than a stub value. A row with no value is listed as `<id>(jev)` on the `unmeasured:` line; a row with a value is judged and shown like any other, ending with the ` jev=unmeasured` mark (injection and `show` alike).

## QCD-KPI ledger

`<resolveLogDir()>/qcd-kpi-ledger.jsonl` (`~/.agents/logs`, or `$AGENTS_STATE_DIR/logs`), append-only and rotated by `hooks/lib/jsonl-rotating-log.js`.
One row is one measurement of one QCD-KPI:

| Field | Content |
|---|---|
| `kpi_id`, `kpi_set_version`, `definition_hash` | Identity; `kpi_id` is never null |
| `method`, `status`, `reason` | `status` is `measured`, `unmeasured` or `empty` (nothing to measure in the window) |
| `value`, `components`, `unit`, `track` | The measurement; `track` only when the source returned one, what its next run and a reader of the row need |
| `jev_part` | `"unmeasured"`, only on rows whose set row has a `jev_part` |
| `measured_at`, `baseline` | When, and the QCD-KPI baseline used |
| `warn`, `hard` | `{breached, terms, reference}` each; `warn` adds `since` and `promoted` |
| `owner_pm`, `priority`, `cadence` | Copied from the set so the injection never reads the set |

The reader (`hooks/lib/qcd-kpi/ledger.js`) reads `.3`, `.2`, `.1`, then the live file, skips blank lines and counts corrupt ones.
`latestById()` keeps the last row per id, unmeasured and empty rows included; `series(id)` marks each row whose `definition_hash` differs from the one before.
Aggregation keys on `kpi_id` alone, across set versions.

## Cadence

`hooks/lib/qcd-kpi/cadence.js` holds both rules as pure functions, shared by the CLI and the injection.
A nightly run is not exactly 24 h apart, so "due" leaves slack and "stale" waits for two missed periods.

| Cadence | Measured again after | Stale after |
|---|---|---|
| `daily` | 20 h | 48 h |
| `weekly` | 156 h (6 days 12 h) | 14 days |

A stale QCD-KPI shows as unmeasured in the injection: the nightly job failed, stopped running, or stopped measuring it. With no QCD-KPI ledger at all, the no-ledger line below tells which of the three states the host is in.

## Injection

For a PM session, `hooks/lib/pm-instructions/inject.js` appends the QCD-KPI block (`hooks/lib/qcd-kpi/inject.js`) after the duties block.
The events that carry it are rows of the injection points table in [lang-directives.md](lang-directives.md#injection-points); no other timing exists.

```
[qcd-kpi qcd_max_fixer_sessions=<n> max=<m> workflow=<w> pm=<p> reserved=<r> unstated=<u>]
KPIs (v<n>): D-OIS Q-XFD ... — read with `bin/qcd-kpi show`
D-OIS HARD value=<value> <unit> baseline=<baseline> line=ratio owner=<pm id> measured=<measured_at>
Q-ORC WARN value=<value> <unit> baseline=<baseline> line=abs owner=<pm id> measured=<measured_at>
spike: D-OIS.in ↑10 (UCL 4.8), ... ; data-short=<n>
unmeasured: Q-CFR(jev), Q-ROP(jev), C-RTT(stale)
omitted: C-WPS WARN owner=<pm id> at=<measured_at>, ...
```

- Header: `[qcd-kpi]` for every level but PML2. PML2 gets the session census of the host (`hooks/lib/session-census.js`, the only implementation of the formula): `qcd_max_fixer_sessions = max(0, floor(max − workflow − 0.25 × pm − reserved − unstated))`, where `workflow` and `pm` are the live sessions (pid alive in the Claude Code sessions dir, read through `hooks/lib/claude-sessions.js`) counted as in `.env` overrides above, `pm` is the unweighted count, `reserved` is the subtracted fixer and launch reservations, and `unstated` the live sessions with no state file; ` reserved=<r>` and ` unstated=<u>` appear only when above 0. When the census cannot count (no sessions dir, an invalid reservations file, or its 500 ms budget passes) the header is `[qcd-kpi qcd_max_fixer_sessions=unknown max=<m>]`. The census runs at most once per assembled PM block (one holder shared by its full, minimal and budget forms) and afresh on every re-injection; PML2 reads `qcd_max_fixer_sessions` as the most HARD fixes it may assign.
- PML2 only: the `KPIs (v<n>)` list line of the newest shipped set follows the header; its length is subtracted from the block's byte cap before the KPI lines are filled; it is left out when the set cannot be read.
- One `spike:` line from the spike file, worse side first; a missing, corrupt or more than 2 days old file shows as `spike(stale)` on the `unmeasured:` line.
- One broken line per QCD-KPI in priority order: a non-reference HARD (a promoted WARN included) wins over WARN, and WARN wins over a reference HARD. Over the cap, better-side spikes drop first, then reference HARD lines, then WARN, then worse-side spikes; a non-reference HARD drops last. A line with `reference: true` adds the reference label after the kind: the Japanese word for "reference value" when `CONV_LANG` resolves to Japanese, `reference` otherwise. `inject.js` holds the only label table.
- `measured=` and `at=` carry the ledger's full `measured_at`, so either goes as is to `bin/measure-prompt-size growth --measured-at`. `value` and `baseline` are rounded for display (one decimal, or two significant digits below 1); the line choice, the rounding and the Jev mark live in `hooks/lib/qcd-kpi/display.js`, shared with `bin/qcd-kpi show`.
- One `unmeasured:` line lists the latest-unmeasured, stale and valueless Jev-part ids with their reasons; a fresh `empty` row is not listed.
- No QCD-KPI ledger at all gives one no-ledger line, picked in this order (`hooks/lib/nightly-jobs-files.js` owns the file names):
  - `nightly-jobs.jsonl` (or a rotated `.1`–`.3`) exists: `no QCD-KPI ledger (nightly jobs ran but wrote none; see nightly-jobs.jsonl)`.
  - else the nightly install marker `nightly-install.json` exists: `no QCD-KPI ledger (nightly jobs installed but never ran; check the scheduled task)`.
  - else: `no QCD-KPI ledger (nightly jobs not installed)`.
  - The job log is checked first, so a host installed before the marker existed, whose runner did run, is not shown as not installed.
- Nothing broken, nothing unmeasured and no spike gives no block (for PML2, the header and the list line).
- The block has its own 2048-byte cap: the lowest-priority broken lines drop first, and the last line, `omitted:`, still names each dropped QCD-KPI with its kind, owner and time (a reference HARD shows as `HARD`), so PML2 can act on a line it cannot see in full. The bytes of that line are set aside before the detail lines are filled; when the names alone do not fit, it ends with `+N more`. The minimal form of the PM block never cuts the names, and a PM block with less room rebuilds this block for that room, so lines dropped there are named too. Dropped spike parts have no id: `(N more broken lines dropped)` counts only them. An over-long `unmeasured:` line keeps at most a quarter of the cap as whole leading ids plus `+N more`, so the count always survives.
- It is left out when the block fails (fail-open) or when the duties block was already cut at its own cap.

### Fixer reservations

Two PML2 sessions reading the same header could both order a fix into one free session, so PML2 reserves one QCD fixer session with `bin/qcd-kpi reserve-fixer --issue <owner/repo#N>` before each order and assigns no fix when the reserve is refused.
The store is `hooks/lib/session-reservations.js`: one host-wide file, `<os.homedir()>/.agents/session-reservations/reservations.json`, written only by tmp + rename under `<file>.lock`.
It ignores `AGENTS_STATE_DIR` on purpose (the `RUN_ALL_CACHE_DIR` precedent): repos with different `.env` values would otherwise split the file and lose the one host-wide lock.
The file is `{version: 1, reservations: [...]}`; each record holds `id`, `purpose` (`qcd-fixer`), `issue` (lower-case `owner/repo#N`), `holder_session`, `reserved_at`, `expires_at` (120 h later: about the 95th percentile of session wall time over 30 days, waits for the user and for peers included) and `claimed_by`. A launch by `wf-spawn` or `pm-spawn` is a record of the same file (`purpose` `session-spawn`, with a `spawn` part), so orders and launches share one limit; `/workflow-init` never claims it, and it holds its slot until the started session counts by its own state or the launch is given up.
PML2 reserves before each order, and the owning PM that received the order reserves again just before it has the workflow session started, and does not start it when refused. The workflow session never reruns `reserve-fixer`: a non-PM caller is refused with `REASON=not-pm`, and its `/workflow-init` claim carries the reservation over.
Reserving an issue already held renews `expires_at`, so a late start cannot run on an expired reservation whose capacity was granted again.
Any other shape is invalid: the census turns unknown and reserve refuses, leaving the file as it is.

When `/workflow-init` writes `context.md`, the new session claims the unexpired, unclaimed records of its issues (`claimed_by`; 2 s lock wait, fail-open).
The census subtracts a fixer record that is unexpired, or claimed by a live session at any age, when:

| Record | Subtracted |
|---|---|
| claimed by a live session whose `workflow_init` is pending, or with no state file | yes (it is not counted as `workflow` yet) |
| claimed by a live counted workflow session | no (counted as `workflow` instead) |
| claimed by a live `waiting` session | no; it stands as a workflow claimer, so reserve answers `REASON=running` |
| claimed by a dead, unlisted or finished session | no; consumed, and the next reserve drops it |
| unclaimed, its issue a key of a live workflow session's `pm_owner_records` | no (that session stands for it) |
| unclaimed otherwise | yes; the holder PM being dead does not release it |

Reserve, under the lock, refuses unless the caller (`CLAUDE_CODE_SESSION_ID`) is an active PM, drops expired and consumed records, answers `ALREADY=1` for an issue already reserved and unclaimed, and grants only while the census gives 1 or more.
An issue whose record a live counted session has claimed is refused with `REASON=running`: a QCD fixer session already runs for it, so a 2nd one is not started; a dead claimer's record is consumed, so the reserve is a fresh one.
`release-fixer --issue` drops the issue's records; any session may run it, and it is idempotent.

## Nightly runner

`bin/nightly-jobs [--bash <path>] [--jobs <path>]` runs the nightly job list (`bin/lib/nightly-jobs/jobs.json`) in order: `qcd-kpi measure`, `qcd-kpi backfill`, then `audit-test-debt`, so the measurement never waits for the audit.
Each job runs as `node <bin> <args…>` from the checkout root; a failed job does not stop the next.
The job gets the runner's env with `dirname(process.execPath)` first on its PATH key (matched case-insensitively, created when absent), so a job that runs `node` by name finds the runner's own node under a scheduler's bare PATH.
Each job appends `{ts, name, exit_code, duration_ms, stdout_tail, stderr_tail}` to `<resolveLogDir()>/nightly-jobs.jsonl`, the one place where a refused set or a crashed measurement is recorded.
The runner writes each job's stdout and stderr to its own streams after the job ends; only the logged tails have secrets redacted.
The runner exits 1 when any job failed or a log row could not be appended, so the scheduler shows the failure.
A new nightly job is one more entry in the list; no new scheduler entry is needed.

The installers `install/win/nightly-jobs-schedule.ps1` and `install/linux/nightly-jobs-schedule.sh` register the runner daily at 03:00; `install.sh` / `install.ps1` call them by default, and `AUDIT_TEST_DEBT_SCHEDULE=off` removes the task.
Run them by hand with `install/linux/nightly-jobs-schedule.sh [--uninstall]` (macOS: launchd; Linux: systemd user timer, else crontab) or `.\install\win\nightly-jobs-schedule.ps1 [-Uninstall]` (Windows scheduled task `agents-nightly-jobs`).
The task runs the main checkout by absolute path, even when installed from a linked worktree: after moving the checkout or changing the Node install, run the installer again. A change of fnm's default alias needs no rerun.
Without the task, PM sessions show every QCD-KPI as unmeasured. Try the audit once first with `bin/audit-test-debt --dry-run`.

Node resolution: a scheduled task starts without the registering shell's version-manager setup, so the installer resolves node at install time, in this order:
1. `NIGHTLY_JOBS_NODE`, when set, is used as given — the explicit way out when the automatic resolution is wrong. A relative value (a bare `node` included) is refused before any check, since the task does not run from the installer's directory.
2. Otherwise the `node` on PATH (`Get-Command node` / `command -v node`).
3. fnm exception: that node is fnm's per-shell copy, gone after a reboot, when it lies under `FNM_MULTISHELL_PATH` (or, with that unset and `FNM_DIR` set, its path has a `fnm_multishells` segment). It is swapped for the default alias, `$FNM_DIR\aliases\default\node.exe` on Windows and `$FNM_DIR/aliases/default/bin/node` on POSIX; without `FNM_DIR` or that file, resolution fails.
4. The result must exist and exit 0 on `node -e "process.exit(0)"`.

Resolution runs before any task is touched; a failure changes nothing and names both `NIGHTLY_JOBS_NODE` and `AUDIT_TEST_DEBT_SCHEDULE=off`.
Windows registers the resolved absolute path as the task's program. POSIX bakes one PATH into every scheduler: the resolved node's dir first, then the registering shell's PATH without the entries under `FNM_MULTISHELL_PATH`.

Bash resolution (#2488), symmetric with node: a scheduler's PATH may put a bash the tests cannot use first (System32's WSL `bash.exe` on Windows), so the installer runs `bin/nightly-jobs --resolve-bash` with the resolved node right after node resolution, in this order:
1. `NIGHTLY_JOBS_BASH`, when set: an absolute path that exists, used as given.
2. Otherwise, on Windows, Git for Windows' `bin\bash.exe` (`hooks/lib/git-for-windows-locate.js`: `CLAUDE_CODE_GIT_BASH_PATH`, then the Git root of a `cmd\git.exe` on PATH, then `%ProgramFiles%\Git`); on POSIX, `bash` on PATH.
3. The result must exit 0 on `bash -c "uname -s"`, and on Windows print `MINGW` / `MSYS` / `CYGWIN`, so a WSL bash is refused even when named explicitly.

A failure changes nothing and names `NIGHTLY_JOBS_BASH` and `AUDIT_TEST_DEBT_SCHEDULE=off`; `--uninstall` / `-Uninstall` never resolves bash.
The installer bakes the path into the job as `bin/nightly-jobs --bash <path>` (task `-Argument`, launchd `ProgramArguments`, systemd `ExecStart`, the crontab line), and the runner hands it to each job as `AGENTS_BASH_PATH` (without `--bash` the variable is removed from the job's env, so a value inherited from a task installed before this change never selects the bash); `bin/audit-test-debt` and the local test compute node start that bash, falling back to `bash` on PATH when it is unset (an interactive run).
After moving or reinstalling Git for Windows or the chosen bash, run the installer again.

Nightly install marker: after a successful register the installer runs its own checkout's `bin/nightly-jobs --mark-installed <scheduler>` (`task-scheduler`, `cron`, `systemd` or `launchd`) with the resolved node, which writes `<resolveLogDir()>/nightly-install.json` `{ts, scheduler, node}`. Writing it in node keeps the log-dir rule in `resolveLogDir()` alone and proves the resolved node runs the repo's code. A marker that cannot be written fails the installer, with the task already registered; a rerun fixes it.
Uninstall runs `--clear-install-marker` best-effort: an unresolvable node only warns, so a broken node never blocks the task's removal. The QCD-KPI block reads only whether the marker exists.
They replace the #2488 `audit-test-debt` task: an existing old task, plist, systemd unit or crontab line is removed before the new one is registered; if that removal fails, nothing is registered and the script exits non-zero, so the old job keeps running alone until a rerun completes the move.
The POSIX installer clears both jobs from every scheduler available on the host (launchd on Darwin, a usable systemd `--user`, crontab), not only the one it registers with, so a scheduler switch never leaves two runners.
Uninstall removes both.

## CLI

`bin/qcd-kpi measure [--now <ISO>] [--set <file>] [--source-registry <file>]` measures every due QCD-KPI and appends one row each; `--set` and `--source-registry` are test seams.
`bin/qcd-kpi backfill [--days <n> | --since <YYYY-MM-DD> | --all]` fills the daily series and exits 1 when a range failed; `bin/qcd-kpi trend [--out <file>]` renders it; `bin/qcd-kpi report` prints the PML2 block without the byte cap ([qcd-kpi/daily-series.md](qcd-kpi/daily-series.md)).
`bin/qcd-kpi show [--id <id>]` prints each id's latest row, its definition changes and the corrupt-line count, for a human.
Its mark names the class the injection shows (`hooks/lib/qcd-kpi/display.js`): `HARD`, `HARD (WARN since <date>)`, `WARN`, `HARD (reference)` or `WARN (reference)`, a WARN row adding ` +HARD (reference)` when its reference HARD is broken too, `ok` when nothing is broken, `EMPTY (<reason>)` / `UNMEASURED (<reason>)` otherwise; a valued Jev-unmeasured row ends with ` jev=unmeasured`.

| Exit | Meaning |
|---|---|
| 0 | measured (unmeasured rows included), or shown |
| 1 | invalid QCD-KPI set or unloadable source registry; the QCD-KPI ledger is not touched |
| 2 | usage |
| 3 | a QCD-KPI ledger append failed (the other rows are still written and stderr names the failed ids), or a reservations write failed |
| 4 | `reserve-fixer` refused: `REASON=not-pm`, `unknown`, `no-capacity`, `running` (these three list the valid records and a `release-fixer --issue` example) or `busy` (the lock stayed held past 15 s) |

`bin/qcd-kpi reserve-fixer --issue <owner/repo#N> [--now <ISO>]` prints `RESERVED=<id> QCD_MAX_FIXER_SESSIONS=<n>` (the value after the grant) or `RESERVED=<id> ALREADY=1`; `--now` is a test seam for the reservation clock.
`bin/qcd-kpi release-fixer --issue <owner/repo#N>` prints `RELEASED=<count>` (see Fixer reservations).
