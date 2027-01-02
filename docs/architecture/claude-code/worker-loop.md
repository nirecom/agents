# Worker loop length

## What it is

The `test-writer` and `code-writer` subagents (the workers) run a tool loop until their task is done.
Every call of the loop sends the whole context again, so a long loop costs far more than its number of calls suggests.

This page covers why the loops grow long, who counters which cause, and what `bin/measure-worker-loop` counts.

## Why the loops grow long

- A worker that reads whole files fills its context, and Claude Code then compacts it.
- A compaction summarizes what the worker has read, so the worker reads the same files again.
  Most re-reads follow a compaction.
- The repeated reads refill the context and bring the next compaction closer.
- A worker that does not know the limit of an edit-blocking hook learns it from a block, and spends calls on the rework.

Test output is a small share of the tool results, so shortening it is not one of the countermeasures.

## Who counters which cause

| Who | What it does | Where |
|---|---|---|
| Main conversation | Names `target_symbols` and `reference_files` when it launches a worker; never line numbers | `skills/write-code/SKILL.md`, `skills/write-tests/SKILL.md` |
| Worker | Locates the place, then reads only that range; keeps notes on the files it will not edit and reads them after a compaction | `## Reading files` of `agents/code-writer.md` and `agents/test-writer.md` |
| Skill driver | Prints the limits of the edit-blocking hooks with the launch, as `CONSTRAINT=` lines | `bin/lib/skill-driver/write-constraints.js` |

- The reading directives sit in the two agent definitions, not in a shared fragment.
  A definition is the system prompt and survives a compaction; a file read at run time does not.
  Change both definitions together.
- The driver only informs: it blocks nothing, and the hooks still judge.
  A constraint it cannot load is reported as `CONSTRAINT_SKIPPED=`, and the launch goes on.
- The limits themselves live in `hooks/lib/size-limits.js`, `hooks/lib/comment-block-scan.js` and the test language registry.

## Measurement

The usage of `bin/measure-worker-loop`, its output and its exit codes are in the header comment of the command.

### Scope

- The transcripts of every project under the transcript base.
- An instance is one subagent transcript, selected by its start; its agent type comes from the `.meta.json` beside it.
  A subagent without a readable `.meta.json` is left out and counted.
- A record after `--until` is never counted, so a period gives the same values while its transcripts exist.
- A record copied by a resume (same `uuid`) counts once.
- Consumption is the token usage weighted by the C-RTT formula of the newest QCD-KPI set.
- Rows are split by agent type, model of the session and model of the instance, with an `all` row for each agent type.

### Instance indicators

| Indicator | Definition |
|---|---|
| call | One `message.id`; synthetic and compact-summary records are not calls |
| long instance | 100 calls or more |
| compaction | One `compact_boundary` record; an instance with 3 or more is a heavy one |
| context | Input, cache write and cache read tokens: at the first call, and just before and after each compaction |
| first compaction | Median number of calls before it, over the compacted instances |
| compaction interval | Calls of the compacted instances divided by their compactions |
| hook block | An error tool result, except one starting with `Exit code`, whose first 600 characters hold a case-marker, comment-block or file-size block; one result counts once, in that order |

### Reading indicators

Paths are compared with `/` separators and in lower case.
A Read whose result is an error counts in none of these.

| Indicator | Definition |
|---|---|
| whole share | Reads with neither `offset` nor `limit`, over all Reads |
| large share | Characters of Read results over 20000 characters, over all Read characters |
| read share | Read characters over the characters of all tool results |
| re-read | A Read of a file already read, classified as below |
| unedited share | Re-reads after a compaction whose file the instance had not edited or written by then |
| cat output | Characters returned by a command whose first word is `cat`, after a leading `cd`; an error result counts too |
| cat re-read | A `cat` of a file already read by Read or `cat` |

The first matching row classifies a re-read:

| State since the previous Read of the file | Class |
|---|---|
| A compaction | after a compaction |
| An edit by the instance | after its own edit |
| The range was already read | no reason |
| Otherwise | new range |

An edit made through Bash is not detected, and `cat` does not change how a Read is classified.
A `cat` that redirects its standard output to a file is not a read.

### Context growth

Only compacted instances count, and the result is an approximation.

- The difference in context between two consecutive calls is distributed; a pair across a compaction, or with no increase, is left out.
- Up to the output tokens of the earlier call, the increase is the output of the worker; thinking is split from visible output by a characters-per-token ratio.
- The rest is shared by character count among Read results, Bash results, other tool results and injected text.

### Consumption per merged PR

- A session and a PR are matched through the `pr-link` records and the PR URLs returned by PR-creating commands in the main transcript.
  Closing an issue is not needed.
- A session's consumption, main and all subagents, is divided equally among the merged PRs it is matched to.
- The match rate is reported for all PRs together, because an unmatched PR has no known model.
- When `gh` fails, the PR tables are left out with the reason; the instance results are still printed.
