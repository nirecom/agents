# QCD-KPI daily series

The QCD-KPI threshold judges one window at a time, so it cannot show a sudden rise or fall, or what a measure did over the months.
The daily series keeps one value per day since the repository began, finds a QCD-KPI spike in it, and draws the long-term trend.
[../qcd-kpi.md](../qcd-kpi.md) owns the QCD-KPI set, the threshold judgment, the ledger and the injection.

## Flow

| Stage | Command | Writes |
|---|---|---|
| Backfill | `bin/qcd-kpi backfill`, run by the cron jobs | daily store, spike file |
| Deliver | PM injection, reading the spike file only | nothing |
| Draw | `bin/qcd-kpi trend` | one HTML file |

The store, the spike file and the HTML live in the log directory, never in the repository.

## Series

`bin/lib/qcd-kpi/daily/sources.js` is the catalog of series; a series is an id plus, where one id has two counts, a `.in` / `.out` half.

| Series | Value of a day | Restorable from |
|---|---|---|
| D-OIS `.in` / `.out` | Issues opened / closed | repository start |
| Q-XFD `.in` / `.out` | Test-debt ledger entries added / removed against the previous day end, on `origin/main` | the ledger's first commit |
| Q-CFR | Fix PRs of that day; earlier PRs are searched from repository start | repository start |
| Q-ROP | Reopens of that day | repository start |
| Q-ORC | Merges that left a concern open | the previous day: the concern-ledger holds current state only |
| D-TTR, D-CLT, C-TCR | Median of the items that ended that day | repository start |
| C-UWT, C-RTT, C-RTR | Median or rate of the sessions that ended that local day | the oldest remaining transcript or workflow state |
| C-RCT | Share over the messages of that local day, so a session over midnight is split between its days | the day after the launch ledger's oldest row, the first day it covers whole |
| `PR.merged` | Merged PR numbers and titles, shown as notes and never judged | repository start |

A count series is zero on a day with nothing to count; a median or rate series has no value that day.
Q-CFR and Q-ROP count on the day the event happened, so a later event never changes a past value.
A number that cannot be recovered is stored as `unrestorable` rather than estimated.
Without a launch ledger every past day of C-RCT is `unrestorable`; a launch ledger that exists but cannot be read fails the range instead, so the next run retries it.
A day of C-RCT carries no session counts; [the weekly row](../qcd-kpi.md#c-rct) does, and its known gap holds for the daily values too.

## Store

`qcd-kpi-daily.jsonl` holds one row per series and day: `{kpi, sub, day, value, status, tz, computed_at}`, with `status` `measured`, `missing` or `unrestorable`.
The last row of a key wins.
It is not rotated, because the trend reads from the oldest day; it is compacted once rows average more than two per key.
It has a single writer and takes no lock, since the store serves one host.

## Backfill

A run covers the days up to yesterday.
It starts at the store's oldest day (the repository start for an empty store), and `--days`, `--since` or `--all` widen it.
It fetches days not yet stored and fetches the most recent days again, because a value can still change after its day ends; only changed rows are appended.
A range that fails is reported, leaves the exit code non-zero and is taken up by the next run, so a host that was off catches up without a manual step.

## Spike detection

`bin/lib/qcd-kpi/daily/xmr.js` applies an XmR control chart: the limits of day `d` are the mean of the measured points before it, plus or minus 2.66 times their mean moving range.
The window is the newest 14 measured points.
With fewer than that, or with `d` itself not measured, the result is data-short rather than "no spike".
Only a value strictly outside a limit is a spike, and it is worse when it lies against the good direction of the series.
A window of all zeros has a limit of zero, so a single event is a spike; this is intended.

Each backfill writes the newest day's spikes and data-short count to `qcd-kpi-spike.json`, replaced atomically.
The injection reads that file alone, so a hook never computes a series or calls `gh` or `git`.

## Trend view

`bin/qcd-kpi trend` renders one self-contained HTML file with inline SVG and no external reference.
It has one chart per series from the oldest day, marks the spikes, and shows on each point the value, the limits and the PRs merged that day, so a spike can be read against the measure that preceded it.
D-OIS also gets weekly opened and closed counts and their running balance, the shape of a bug trend curve.
The balance is an approximation: it ignores reopens, and it skips days that were not measured instead of counting them as zero.
