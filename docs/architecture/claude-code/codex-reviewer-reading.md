# How the codex reviewer reads files

## Why

A review prompt cannot carry everything a judgement needs. A delta round sends only what changed, and
the prompt of a code or test review carries no diff at all ([review-groups.md](review-groups.md)). The
reviewer therefore has to read the change, callers, definitions and siblings itself, without gaining a
way to read secrets or files outside the repository through this repository's own tools.

Two properties matter more than convenience:

- A review that could not read what it needed must not look like a review that found nothing.
- The reviewer's settings must not depend on, or change, what the user configured for codex.

## One place that starts codex

`bin/lib/codex-reviewer.sh` is the only place that starts the reviewer. `bin/review-plan-codex`,
`bin/review-code-codex` and `bin/concern-ledger-confirm-fixed` all go through it, so the restrictions,
the model and the failure judgement cannot drift apart between them.

Every restriction is a launch argument. The user's own codex configuration and rules are ignored for
the run and never written to. When the user starts codex directly, none of this applies: their own
configuration, CodeGraph connection included, decides.

An unknown feature name in the list of disabled features stops codex from starting. The run then
fails; it is never retried with the restriction removed.

## Why reads go through one MCP server

The shell is disabled and `bin/mcp-fs-server.js` is the intended way to read. A shell cannot be
limited by file name, while a server judges each path. `bin/lib/mcp-fs-server/access.js` owns that
judgement for the tools that read the repository: the path must stay inside the repository after links and Windows aliases are
resolved, and must not have a denied name. A refusal has one wording, so it does not tell whether the
file exists.

| Tool | Purpose |
|---|---|
| `read_file` | one whole file |
| `search_text` | literal search; lists the files it could not read, so a miss is not mistaken for absence |
| `codegraph_explore` | symbols, callers and call paths; offered only when `CODEGRAPH=on` |
| `read_review_diff`, `read_plan_file` | the change under review and its plan files; offered only to a code or test review, and limited to the files the launcher listed ([review-groups.md](review-groups.md)) |

### Why CodeGraph is called behind the server

Connected directly, CodeGraph lets the caller name another project, and it can answer from the index
of a different worktree, which holds another branch's code. The server fixes the root to the
repository under review, refuses an index reached through a link that leads elsewhere, and checks the
output. When a path in the output would be refused, the whole answer is withheld rather than edited.

CodeGraph is an aid, because the review stands on `read_file` and `search_text` alone. A missing
index, a timeout or a failed output check is therefore a normal answer that says to go on without it,
and the review stays valid.

## Model and effort

The reviewer uses the newest Sol model at effort `high`. Codex offers no alias for "the newest Sol",
so `bin/lib/codex-reviewer/model-settings.js` takes the largest version among the listed
`gpt-<version>-sol` models. A new version is followed without a change here; that it may review worse
than the one before is an accepted risk.

When no model can be chosen, or the chosen one does not support the effort, the run fails. It never
falls back to a weaker model or effort, because that would weaken the review without anyone noticing.
The `## Codex Review Scope: MODEL` line names what was used.

## Truncation

Codex cuts a long tool result in the middle unless two limits are both raised: the launch argument
`tool_output_token_limit`, and a line the model must put at the start of each tool call. The second
one can only be requested in the prompt (`bin/lib/codex-reviewer/prompt-note.sh`), which also forbids
shortening the text and asks the model to name a file that still came back cut.

## When a review is void

`bin/lib/codex-reviewer/mcp-outcome.js` judges each run from codex's own output and the server's read
log. A void review is `FAILED`, and the loop goes on to the Claude fallback.

| Reason | Meaning |
|---|---|
| `MCP-READ-FAILED` | a read failed for a reason other than a refusal or a file that cannot be served |
| `MCP-OUTCOME-UNKNOWN` | whether reads failed cannot be told |
| `MCP-READ-NONE` | none of the files the review had to read was served |
| `MODEL-UNRESOLVED` | no model could be chosen |
| `empty reviewer output` | codex ended without an answer |
| `no assigned diff was read` | a review group read none of its files ([review-groups.md](review-groups.md#when-a-group-fails)) |

One failed read voids the review even when a later read succeeds: codex's output does not name the
path, so the two cannot be matched.

`## Codex Review Scope: UNREAD` lists the paths the reviewer asked for and never got (`vanished`,
`absent`, `too-large`, `binary`, `unreadable`). It leaves the verdict alone, because a reviewer often
tries paths that need not exist. `bin/concern-ledger-confirm-fixed` is stricter: closing a HIGH
concern needs its evidence, so a file that vanished, is too large or is binary leaves the ledger
unchanged.

## Which test targets count as reviewed

A test review lists its targets as paths, and the reviewer reads them. "Sent" then no longer means
"seen", so `bin/lib/review-baseline/served.js` counts a target as reviewed only when all of these hold:

- its staged version is still the one that was listed;
- the server returned it: its whole diff ([review-groups.md](review-groups.md#which-files-count-as-reviewed)),
  or, in a full review, the whole file with the same bytes and no difference in the working tree;
- the reviewer did not name it on an `UNREVIEWED:` line.

Any other target becomes Dropped and keeps its last reviewed version, so the next round sends the
difference from that version ([review-baseline.md](review-baseline.md)). A name on an `UNREVIEWED:` line
must match a sent path exactly; any other name is only a warning. The Claude fallback does not read
through the server, so for it the second condition is not checked.

## Remaining limits

- Neither the read log nor a missing `UNREVIEWED:` line proves that the model read a file to its end.
- Codex's `apply_patch` cannot be turned off. The read-only sandbox stops it from writing, but
  matching a patch reads the target, also outside the repository, and so can confirm a guessed line.
- The denied names are narrower than the rule that withholds file contents from a diff (names that
  contain `secret` or `token`, for example). For the difference, only the prompt tells the reviewer
  not to read.
- CodeGraph's relation sections carry no path, so a symbol name from a denied file can remain. With an
  outdated index, the path of a deleted denied file can also remain where it cannot be recognized as
  a path.
