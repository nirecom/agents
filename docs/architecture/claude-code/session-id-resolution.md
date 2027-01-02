# Session-ID Resolution

What this file owns: the boundary between the two identifier families, why the resolver is
supplied-only, the `bin/resolve-session-id` bridge's rc contract, and the contract of the static
guard. The chain's 3-tier shape is described in
[workflow-runtime.md](workflow-runtime.md#bashcli-side-resolution) and is not repeated here.

## Two identifier families that share one variable name

| Family | Question it answers | Canonical resolver |
|---|---|---|
| CC session UUID | which process am I? | `hooks/workflow-state/session-id.js` — `resolveSessionId()` |
| Workflow session id | which plan artifacts are mine? | `hooks/lib/resolve-workflow-session-id.js` — `resolveWorkflowSessionId()` |

They are different concepts: one identifies the running agent, the other names a namespace of
files. The confusion is that both travel under the env var name `SESSION_ID`, so a caller that
exports it for one family silently satisfies the other's check with a wrong value.

Merging the two, or renaming the variable, is a non-goal here. Renaming crosses skill
procedures, scripts, and the shells that invoke them at once, and the payoff is naming hygiene
rather than a fixed failure. The families stay separate and are stated, not unified.

## Supplied-only: no filesystem inference

`resolveSessionId()` is a strict 3-tier SUPPLY-only chain, tried in order and returning the
first match:

1. `ctx.sessionIdFromInput`
2. `CLAUDE_CODE_SESSION_ID` — CC-native, set by the Claude Code binary in every hook and
   tool subprocess (see [Entrypoint coverage](#entrypoint-coverage))
3. `ctx.transcriptPath` basename

All three come from the calling process's own context, so none of them can name a different
session. When none match, it returns `null` — never a guess.

An earlier chain additionally inferred an id from filesystem traces — `WORKTREE_NOTES.md`
scanning in the caller's own worktree and a JSONL mtime scan across transcript directories —
as lower-priority tiers, gated by an `allowFilesystemInference` flag that fail-closed callers
set to `false`. That inference was removed entirely (#2270): in a concurrent environment it
could return the session that was last active rather than the caller's own (#1082), and every
caller that needs a session id either has one of the supplied sources or should fail rather
than guess. There is no flag to opt back into inference; the chain has only the one shape now.
The repo-manufactured relay tier was removed later (#1091, see [Retired relay](#retired-relay)).

The same reasoning explains why several sites read the env directly instead of calling the
resolver at all: a scratchpad allow root, a session-scoped marker file, and an audit
attribution id each get *worse* if an inference fills the gap. Those sites carry an inline
waiver naming the role (below).

Note: `hooks/lib/resolve-workflow-session-id.js` — the *workflow*-session-id resolver, a
different family (see the table above) — keeps its own chain for its own namespace:
1. `WORKTREE_NOTES.md` (CWD, then git common-dir), 2. `CLAUDE_CODE_SESSION_ID` when a
`<value>-*.md` plan artifact exists, 3. sibling-worktree scan, 4. a depth-scored scan of recent
`*-context.md` files, where a candidate whose context.md contains `CLAUDE_CODE_SESSION_ID` wins
and several candidates with no such winner resolve to `null`.

A `Session-ID:` line of `WORKTREE_NOTES.md` that names an ancestor of the current session stands for the current
session (`hooks/lib/notes-session-owner.js`, #3197), so a session that continues another's work is not taken for it.
The line is also rewritten to the current session on adoption and on native worktree entry. A line naming an unrelated
session is taken over only when that session's state points at this worktree and it is known to have ended.

## Entrypoint coverage

The relay retirement (#1091) rests on `CLAUDE_CODE_SESSION_ID` reaching every process that
used to read the relay. Observed before removal (P0, 2026-10):

| Entrypoint | Hook processes | Bash tool |
|---|---|---|
| Interactive (VS Code) main / subagent | set by the CC binary | `CLAUDE_CODE_SESSION_ID` = the session id; the relay's env file was not set |
| Headless (`claude -p`) main / subagent | set by the CC binary | inherits from CC |
| git hook (grandchild of the Bash tool) | — | inherits from the Bash tool |
| CI (`.github/workflows/`) | — | out of scope: no workflow invokes `claude` or consumes a session id |

Decision: **branch A** — no gap, so no explicit hook-side `session_id` plumbing was added.
`tests/hooks/TL3-hook-session-id-entrypoint-coverage.sh` (gated on `RUN_TL3`) re-verifies the
headless main (E1), headless subagent (E2), and git-hook (E3) rows against a real `claude -p`.

## Retired relay

Until #1091, `hooks/session-start.js` appended `CLAUDE_SESSION_ID=<sid>` to the file named by
`CLAUDE_ENV_FILE` on every SessionStart (startup/resume/clear/compact), with no dedup. That
relay never reached the Bash-tool subprocess (Anthropic bug #27987), was redundant once
`CLAUDE_CODE_SESSION_ID` became Priority 2 (#1093), and its unbounded growth eventually broke
Bash tool calls in long sessions.

- **Removal.** The append, the relay tier in both resolvers, and every peripheral fallback read
  are gone. The workflow resolver's former Priority 3 (env file value plus `<sid>-intent.md`)
  was strictly subsumed by Priority 2 wherever both values were present and equal, which P0
  confirmed for every entrypoint.
- **Tie-break input.** The depth-score tie-break now takes its CC UUID from
  `CLAUDE_CODE_SESSION_ID` instead of re-reading the env file. Processes that see only the
  native id now resolve a single candidate whose context.md carries their UUID, where the old
  input produced `null`; no case that used to resolve now returns `null`.
- **Purge.** A temporary migration
  (`hooks/lib/temporary-migrations/legacy-session-id-relay-purge.js`, called from
  `session-start-followup.js`) removes already-accumulated `CLAUDE_SESSION_ID=<id>` lines from the
  current session's env file, touching no other line and never creating the file.
- **Tombstone.** `bin/check-session-id-ssot.sh` forbids both names anywhere in the tree (see
  [The static guard](#the-static-guard)).

## The bridge rc contract

`bin/resolve-session-id` wraps `resolveSessionId()` for bash callers that cannot `require()` the
Node module directly. It is the canonical (SSOT) definition of these exit codes — every caller
maps rc 2 to "no session" and treats every other non-zero rc as a fault to propagate or fail
closed on, never as "no session":

| rc | Meaning |
|---|---|
| 0 | stdout carries the resolved session id |
| 2 | session id unresolvable — no supplied tier had one; the *only* "no session" rc |
| 3 | the resolver itself threw — a bridge fault, distinct from "no session" |
| 70 | invoked through `node` instead of `bash` (#1532 misinvocation guard) |
| 127 | `node` not found on `PATH` |

`bin/run-codex-review-loop --format security-code` (which invokes `bin/review-code-codex`) and
`tests/hooks/fix-882-resolve-worktree-path/cases-2270-bridge-rc.sh` both read this table as
authoritative rather than restating the contract themselves.

## The static guard

`bin/check-session-id-ssot.sh` flags session-id env reads that bypass the resolver. It runs from
`hooks/pre-commit` in the agents repo and blocks on rc 1 (violations) and rc 2 (usage error — a
mistyped flag must not read as a pass).

**In scope:** Node `process.env` access to `SESSION_ID` or `CLAUDE_CODE_SESSION_ID`, written
either dotted or as a bracket with a string literal. Detection
is by construct, not by file extension, so a `node -e` program embedded in a bash script is
scanned like any other Node source.

**Out of scope, deliberately:**

- *Bash `$SESSION_ID` expansion.* Not statically separable from a local variable of the same
  name; flagging it produces dozens of false positives in scripts that expand a value they were
  handed on a `--session` flag.
- *Computed `process.env[name]`.* Undecidable without dataflow analysis.
- *`WORKFLOW_SESSION_ID`.* A different family, and every read site uses it as an explicit
  override checked *before* delegating to a resolver — a sanctioned contract, not a bypass.
  Revisit if the workflow-session-id family gains a bash bridge and the override shape settles.

The guard stops new direct reads from landing. It does not prove the tree has none: propagation
through the `env` command and the two undecidable forms above are outside what a static scan can
see, and no completeness is claimed.

**Exemptions.** The guard's data file `bin/check-session-id-ssot/path-tables.txt` alone owns
the exemption lists; they are not duplicated here. The guard reads that file from the tree being
judged, with the same fallback and fail-closed rule as the
[RC-4 lint](state-dirs.md#rc-4-lint), so a PR can add an exemption and rely on it in one commit. Two
kinds exist: whole-file allowlist entries, reserved for the canonical resolvers themselves, and
per-line inline waivers spelled `session-id-ssot: waived (<role>) — <reason>` on the read's own
line or the line above. A waiver with an empty reason is treated as a violation, since a marker
with nothing behind it is the rubber stamp the guard exists to prevent.

**Retired-relay tombstone (#1091).** A second check forbids the two retired relay names
anywhere in the tracked tree — code, tests, skills, rules, and Markdown alike — matched on word
boundaries. Append-only records (history, changelog) and the test archive are out of scope, and
the data file's `[TOMBSTONE_EXEMPT]` section names the few files that must still spell the names. No inline
waiver excuses a match: the names are retired, so no legitimate use exists to waive.

## Session inheritance identifiers

Session inheritance names its two generations session-upstream (the generation a `--from`
resume reads from) and session-downstream (the generation that resumes); prose uses those two
terms only.

- **Inside one module** an identifier for either generation is `upstreamSid` / `downstreamSid`
  (and the matching `upstream...` / `downstream...` forms).
- **Outside a module** — a state file field, a CLI output key, a refusal code, an environment
  variable, a setting, a CLI flag, a file name — the name contains `session`, for example
  `downstream_session_id`, `downstream_session_cwd`, `session_upstream_aborts`.
- **Exception: `upstream_copy_seq`.** The state handoff record's raw reader does not go through
  a migration and a finished session-upstream's file is never rewritten, so any rename keeps a
  permanent read of the old key, and a revert stops the hook. The name carries no rejected
  synonym, so only naming consistency would be gained; the key keeps its name.

`bin/check-root-names.sh` (check `session-terms`) rejects the rejected synonyms in the tracked
tree; the list and its exemptions are in [root-names.md](root-names.md).

## Known limitations and follow-up candidates

- **No bash bridge for the workflow-session-id family.** `resolveSessionId()` has
  `bin/resolve-session-id`; `resolveWorkflowSessionId()` has no equivalent. Four skill scripts
  therefore still require the caller to export `SESSION_ID`:
  `skills/review-tests/scripts/run-codex-review-loop.sh`,
  `skills/review-plan-security/scripts/run-codex-review-loop.sh`,
  `skills/make-detail-plan/scripts/run-codex-review-loop.sh`,
  `skills/make-outline-plan/scripts/run-codex-review-loop.sh`.
  They fail loudly (`${SESSION_ID:?}`) rather than skipping silently, so the gap is visible
  rather than dangerous. Adding the bridge means a new PATH-exposed entrypoint with its own
  output contract and tests, applied to all four sites at once.
- **Bridge-caller migration is partial (CPR-ORTH gap).** `bin/resolve-session-id`'s rc=3
  fail-closed fault contract landed with this diff, but not every caller that shells out to a
  bridge-shaped script was migrated to distinguish rc=3 (fault) from rc=2 (no session) — e.g.
  `skills/worktree-start/scripts/derive-worktree-name.sh`, `bin/resolve-merge-base.sh`, and the
  `codex-core.sh` / `gemini-core.sh` provider wrappers. Each still treats any non-zero rc
  uniformly. Filed as a followup in the same spirit as #2273.
