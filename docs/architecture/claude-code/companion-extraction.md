# Companion extraction

What the companion pre-check of `/clarify-intent` guarantees, and why it is built the way it is (#1682, #3118).
It finds open issues that could be handled in the same session as the primary issue, and shows at most five of them.

Entry points, outermost first:

| Layer | Script | Role |
|---|---|---|
| Watchdog | `skills/clarify-intent/scripts/precheck-companions.sh` | Bounds the whole run, reports the status |
| Worker | `precheck-companions/worker.sh` | Runs the extraction and writes the record; its decomposition verdicts are fixed placeholders, not an evaluation |
| Extraction | `bin/github-issues/find-companion-issues.sh` (through `companion-search.sh`) | Candidates, reasons, order |
| WIP | `bin/github-issues/wip-state.sh check-many` | Drops the issues another session holds |

## Why it is bounded

The previous form asked `gh` once or more per candidate and had no limit of its own.
For #3228 it took about 151 seconds and 103 `gh` calls, longer than the 120 seconds a Bash tool call gets by default, so the session saw no result at all.

| Where the 151 seconds went (approximate, from one trace) | Seconds |
|---|---|
| WIP check, one issue at a time | 72.5 |
| `gh` calls of the extraction itself (50) | 50.0 |
| About 650 starts of small processes (`basename`, `jq`, `tr`) | 16 |
| Shell loops | 12 |

Two things follow: issues are read in batches, and the evaluation runs in one node process.
Measured the same way on 2026-12-26, the whole pre-check for #3228 took 8 to 9 seconds and 8 `gh` calls.

## Three limits

Each limit covers a failure that the one inside it cannot see.

| Limit | Value | Covers |
|---|---|---|
| One `gh` call | 10 s | A call that does not answer |
| The extraction | 60 s, 46 calls | Many calls that each answer slowly |
| The watchdog | 80 s (backstop 86 s) | node or the shell itself hanging, before or after the extraction |

The worst case is 95 seconds, inside the 120 seconds, so a caller sets no limit of its own.
`find-companion-issues/limits.js` owns the values of the first two, `precheck-companions.sh` those of the third: the watchdog has to work even when node does not start.

The call budget is reserved from the inside out, so that the search can never starve the stages after it:

| Share | Calls |
|---|---|
| Repository name, primary issue, sibling list | 3 |
| Further comment pages of the primary | 2 |
| Candidates, 20 per call | 10 |
| Further comment pages of the candidates | 3 |
| WIP: 2 to prepare, 20 issues per call | 12 |
| Word search, one per term | 16 |

The word search ends 25 seconds after the start and the reading of candidates after 42, which leaves 18 seconds for WIP.

## What becomes a candidate

- References in the primary's text, open siblings under the same parent, and a word search for each repository identifier in the primary's title.
- Closed issues, `meta` issues, the parent and the excluded numbers are dropped.
- A candidate whose only reasons are a shared identifier or shared title words is dropped **before** the list is cut to five. Shared words are common between unrelated issues, and such candidates used to push out better ones.
- The script does not judge whether two issues belong together. A sibling is only marked as one; the model reads both issues and decides (`skills/clarify-intent/reference/companion-batch-presentation.md`).

## An incomplete answer says so

"No companion" and "could not look" lead to different decisions, so they are never reported alike.
The exit codes and the output lines are owned by the script headers: `find-companion-issues.sh` for the extraction, `precheck-companions.sh` for the pre-check.

- An extraction with a `NOTICE` or `UNREADABLE` row never exits 0: it exits 3 when the rest was checked, 4 when nothing could be (the primary issue was not readable, for one). Cutting the list to five is the specified result and gives no notice.
- A candidate whose WIP state is unknown stays in its place, marked `unverified`: dropping it would hide an issue because of a network error.
- The pre-check prints `RUN_ID` and `STATUS` first and writes the same id to `companion-precheck.json`. A reader compares the two, so the record of an earlier run is never taken for this one.

## Stopping

Ending the shell is not enough. On Windows a signal can remove the Git Bash process and leave the native `gh` it started, with nothing pointing at it any more.
So every long-running child registers its process id first (`companion-launch.sh`), and `companion-stop.sh` ends what is registered.

- The stop writes its mark, then lists, then ends; a start registers, then looks for the mark. One of the two always sees the other, so no child slips through between them.
- On Windows the stop first suspends the registered process tree. If `taskkill` ended a shell in the middle of a fork, the half-made child would stay, and nothing would point at it.
- Windows ends the native process tree; POSIX sends TERM to the process group, then KILL after 3 seconds. A stop gives up after 5 to 6 seconds, also when `taskkill` does not answer.
- The time limits inside call the same stop before the plain timeout does, for the same reason.
- After a watchdog stop the output is thrown away even if the worker finished meanwhile: `STATUS=failed`, `NOTICE outer-kill`, exit 4.
