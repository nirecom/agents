# Jobs an OS timer starts

The cron jobs measure the QCD-KPI ([qcd-kpi.md](qcd-kpi.md)) and audit the test debt ([test-debt-audit.md](test-debt-audit.md)) at set times.
Both read numbers that belong to a repo, not to a PC, so one PC per repo is enough, and two PCs would write two diverging ledgers.
This document explains which PC runs them, when, and what happens when a part of that fails.

Four questions stay separate throughout the code, because each has its own owner and its own failure:

| Question | Where the answer lives | Who changes it |
|---|---|---|
| Which PC is responsible for the repo? | the shared record on `origin` | the PM commands, and a run that finds the record empty |
| Is a timer registered on this PC? | the OS scheduler of this PC | `timers.js` only |
| Does this PC have a PM of the repo? | the PM state of this PC | the PM commands |
| Is a job switched on? | `RUN_QCD_KPI`, `RUN_AUDIT_TEST_DEBT` in this PC's `.env` | the user |

A failure to register a timer never changes the shared record, and a change of the record never waits for the timer.

## Jobs

The list is `bin/lib/cron-jobs/jobs.json`.

| Job | Frequency | Key |
|---|---|---|
| `qcd-kpi` | `every-slot`; each KPI then follows its own cadence | `RUN_QCD_KPI` |
| `qcd-kpi-backfill` | `daily` | `RUN_QCD_KPI` |
| `audit-test-debt` | `daily` | `RUN_AUDIT_TEST_DEBT` |

Each key takes `auto`, `on` or `off`.
An empty value means `auto`, and so does an unknown one, which is also reported.

- `RUN_QCD_KPI=auto` is on when this PC has the PML2 of the repo, because that PM is the one who acts on the numbers.
- `RUN_AUDIT_TEST_DEBT=auto` is on when the test duration ledger adds up to more than 60 minutes, and off when the ledger cannot be read. A light suite has no debt worth a daily audit.

## Which PC is the repo primary host

The shared record is one git ref on `origin`, `refs/agents/repo-primary-host` (`bin/lib/cron-jobs/primary-host.js`).
A git ref works on every forge and needs no API, token scope or extra service.

- The ref points straight at a JSON blob. There is no commit, so no author name or email address is published.
- The blob holds a random UUID for the PC, the PM's id and level, and the time of the write. It holds no hostname, IP address or user name, because the repo may be public.
- A write is a push with a lease on the value just read, so two PCs cannot both win.
- The ref is read again after every push, whatever the push reported.

GitHub is the only forge this was checked on.
GitLab is expected to work and has not been tested.

### What a run decides

`decide.js` looks at the facts in this order and stops at the first that applies.

| Fact | Action |
|---|---|
| The uninstaller ran on this PC | `release` |
| Both keys are `off` | `release`; the shared record stays as it is |
| The record names this PC | `run` |
| The record names another PC | `release` |
| The record cannot be read | follow the last reading: this PC → `run`, another PC → `skip`, empty → `run` with a PM and `skip` without one |
| The record is empty, and this PC has a PM of the repo | write this PC into the record, read it back, and decide again |
| The record is empty, and the repo of a PM here is unknown | `hold` |
| The record is empty, and this PC has no PM of the repo | `release` |

The four actions:

- `run` keeps the timer and measures.
- `release` removes the timer.
- `skip` changes nothing this time.
- `hold` keeps the timer and does not measure until a person settles the cause.

When the record is empty and cannot be written, the PC with a PM measures anyway.
A day measured twice can be told apart later; a day nobody measured is lost.
A repo without an `origin` is decided by the PM alone.

### How a PC takes over or steps down

The PM commands leave a request (`hooks/lib/cron-jobs/enqueue.js`), and `requests.js` applies the requests from the oldest.

| Command | Change to the shared record |
|---|---|
| `init` | writes this PC when the record is empty, or when this PC has the PML2 and the record names a PML1 |
| `promote` | writes this PC, unless the record is newer than the request |
| `remove` | empties the record, only when it names this PC and no PM of the repo is left here |

A request is written before the PM state changes and confirmed after, so a command that dies halfway is settled against the PM state instead of being lost.
A request that fails stays and is tried again later; after 7 days it is dropped.
The last error is shown in the next PM block.
A session start hands waiting requests to a background process, so no session waits for the network.

To move the responsibility on purpose, run `/pm-promote` on the PC that should have it.

## When the timer goes away

The timer is removed from a PC in four cases:

1. Another PC became the `repo primary host`.
2. No PM of the repo is left on this PC, and the record does not name it.
3. Both keys are `off`.
4. The user ran `uninstall.ps1` or `uninstall.sh`.

The keys are the only supported way to stop the jobs.
Disabling the timer in the OS does not move the responsibility, so nobody would measure.
The installer and the PM commands therefore enable such a timer again and say so in one line; a scheduled run or a session start leaves it alone.

### The uninstaller

The uninstaller covers only the cron jobs today and lists what it leaves behind.
It needs neither node nor git and pushes nothing, so it still works on a half-broken install.

- It first writes a mark that this PC is uninstalled, then waits for a running change, removes the timers, and checks the OS list.
- While the mark exists, no run, session or PM command registers a timer. Only the installer clears it.
- When the shared record still names this PC, it tells the user to run `/pm-promote` on another PC.
- It exits 0 when nothing is left and 1 when a timer is left, cannot be checked or may come back.

## Times

`CRON_JOBS_SCHEDULE` holds one or two local times separated by `;` and defaults to `3:00; 15:00`.
A value that cannot be read falls back to the default, with the reason shown.
Re-run the installer after a change: the times registered in the OS win over the setting until then.

A *slot* is one scheduled local time on one date (`hooks/lib/cron-jobs/schedule.js`).

| Frequency | Slots |
|---|---|
| `every-slot` | every time |
| `daily` | the first time of each day |
| `weekly` | the first time of the day it falls due |

Work is owed per slot rather than per start of the timer, so a PC that was asleep catches up at the next start.

- A slot is tried at most twice.
- A KPI is done when the ledger has its row; for an `every-slot` KPI, only when that row has a value.
- Any other job is done when it has ended, failed or not.
- A weekly KPI that got no value is tried again the next day.

## One run

The timer starts `bin/cron-jobs run` from the main checkout, also when the installer ran in a linked worktree.

1. Take `runner.lock`. A second runner exits 0 at once.
2. Apply the waiting requests and decide the action.
3. Run each owed job in turn. A slot that falls due meanwhile, or within 5 minutes, is taken by the same runner.
4. Run `reconcile`, which brings the timer in line with the decision, for at most 4 minutes.

`change.lock` guards the requests, the record and the timers.
A runner that cannot take it within 120 seconds writes nothing and only decides.

Each job is a separate node process with the environment the runner itself was given.
What the runner read from `.env` is not passed on; a job reads `.env` itself.

The job log `cron-jobs.jsonl` gets a line for every decision and for the start and end of every job.
A job whose start line cannot be written is not started, because its second try could not be counted.
Secrets are removed from the output tail kept in the log.

### Commands

| Command | Exit codes |
|---|---|
| `bin/cron-jobs run` | 0 done, or another runner is active; 1 a job or the clean-up failed, or the log or job list is unusable |
| `bin/cron-jobs reconcile` | 0 done; 1 a timer could not be changed or the lock was not free; 3 the timer was left as it was |
| `bin/cron-jobs resolve-bash` | 0 found; 1 not found |

Exit 2 always means a wrong argument, and nothing was done.

## Files on the PC

`~/.agents/cron-jobs/` holds the PC's UUID, the last reading of the record, the requests, both locks and the uninstalled mark.
It ignores `AGENTS_STATE_DIR`, so that every session and the timer see the same PC.
The job log and the install marker are in the workflow log directory.
A file with an unknown version or broken JSON counts as unreadable and is not overwritten; only the last reading is written anew.

`hooks/lib/cron-jobs/expected.js` answers "should this PC be measuring?" from these files alone, with no network call.
The PM block uses it, so a PC that is not meant to measure shows no warning about stale values.

## Registering the timer

| OS | Scheduler |
|---|---|
| Windows | Task Scheduler, task `agents-cron-jobs` |
| macOS | launchd |
| Linux | a systemd user timer, or crontab |

`timers.js` keeps one working timer at every point: it finds or registers the wanted timer, checks it in the OS list, updates the install marker, and only then removes the others.
The timers of the former names, `nightly-jobs` and `audit-test-debt`, are removed the same way.

- An OS list that cannot be read counts as unknown, never as empty, and nothing is removed.
- launchd cannot replace a job in one step, so its timer alternates between `cron-jobs.a` and `cron-jobs.b`.

### Which node

The timer has no login shell, so the installer resolves an absolute path.

1. `CRON_JOBS_NODE`, which must be absolute.
2. The `node` on `PATH`.
3. When that is the per-shell copy of fnm, which disappears with its shell, the default alias of fnm instead.

The result must exist and run.
Windows puts the path into the task; POSIX writes one `PATH` with that node's directory first.

### Which bash

On Windows, a bare `bash` can be the WSL one, which cannot run the tests (#2488).

1. `CRON_JOBS_BASH`, an absolute path that exists.
2. Windows: the `bin\bash.exe` of Git for Windows, found by `hooks/lib/git-for-windows-locate.js`. POSIX: the `bash` on `PATH`.

It must answer `uname -s`, and on Windows the answer must be MINGW, MSYS or CYGWIN.
The path is registered as `--bash <path>` and reaches the jobs as `AGENTS_BASH_PATH`.

Both are resolved before any timer is touched.
On a failure nothing changes, and the message names the key to set and the two keys that switch the jobs off.
Removing a timer needs no bash.
Re-run the installer after moving Git, bash, node or the checkout; a new default version in fnm needs nothing.
