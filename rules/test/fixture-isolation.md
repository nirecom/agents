---
paths:
  - "tests/**"
---

# Test Fixture Isolation

Keep a test's side effects inside its own temp directory, never in the real `$HOME`.

## Dual-pin the plans dir

Pin `WORKFLOW_PLANS_DIR` in every place `WORKFLOW_STATE_DIR` is pinned.
With one alone, the supervisor emitter still targets the real plans dir.
Pin both once, at top level, before the first line that runs a hook or bin entrypoint.
Write `export WORKFLOW_STATE_DIR=… WORKFLOW_PLANS_DIR=…`, or `harness_isolate <tmp>` (pins both).
A pin inside a function body is no pin.
A function defined before the pin counts as running at its definition line.
Never use inline-only pins (`WORKFLOW_STATE_DIR=… node …` per call) or pin after the first exec.
Point the cleanup trap at a `readonly` tmp-root variable, never at a pinned variable a case may re-point.
For a default-path case, clear the pin on that one call with `env -u WORKFLOW_STATE_DIR …`.

`bin/check-plans-dir-isolation.sh` is the gate for `tests/**/*.sh` and for the retired variable name in any tracked file.
- A sourced helper inherits a pin only through a statically resolvable `source` path placed after the pin of every resolved parent; otherwise pin in the helper.
  - Resolvable paths: `$(dirname "$0")`, `${BASH_SOURCE%/*}`, or a once-assigned dir variable.

## Guard fixture git calls

Start every variable `git -C` argument with `"${NAME:?}"` (`"${1:?}"`, `"${TMPDIR_BASE:?}/x"`).
Treat every git call not proven to be a read as a write.
`bin/check-plans-dir-isolation/fixture-git-verbs.js` owns the read table.
Guard a write without `-C` (`git init "$x"`, `harness_git_init "$1"`) by hand; the gate does not see it.
A fragment is a file under `tests/<cat>/<group>/` that runs only through its group's entry.
Its first code line: `[ "${TEST_FIXTURE_GROUP:-}" = "<group>" ] || { echo "run through the <group> entry" >&2; exit 1; }`.
A sourced helper's first code line: `if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "<file>: source only" >&2; exit 1; fi`.
Export `TEST_FIXTURE_GROUP=<group>` in every entry before it sources or runs a group file.

The gate axes:
- `G-unguarded-git-C`: unguarded `-C` on a write.
- `G-no-verify-without-C`: hook-skipping commit with no `-C`.
- `G-fragment-no-entry-check`: group file without either first line.

Existing hits live in `tests/fixture-git-baseline.tsv`; shrink it with `--write-baseline`; never grow it.
Growth passes only through the WORKFLOW_OFF exit (`/enforce-workflow-off`).

## Unset inherited session IDs

Unset `CLAUDE_CODE_SESSION_ID` before spawning a hook; otherwise the test mutates the live session's state file.
Point `CLAUDE_TRANSCRIPT_BASE_DIR` at an empty fixture directory whenever the code under test can reach the default session resolution chain.

## TL3 launch ledger and transcript copy

In every test that runs the TL3 launch helper (`tests/lib/tl3-claude.sh`, `tl3-claude.js`) with a stub `claude`:
- Point `TL3_LAUNCH_LEDGER` and `TL3_TRANSCRIPT_COPY_BASE` into the temp directory, so no stub launch counts as real.
- Point `HOME` and `USERPROFILE` at an empty temp directory.

Leave `TL3_LAUNCH_LEDGER` and `TL3_TRANSCRIPT_COPY_BASE` unset in a test that launches the real `claude`.

## Neutral CWD and fixture project dir

Run from a temp directory, not the worktree.
Point `CLAUDE_PROJECT_DIR` at a throwaway `git init` fixture when the code under test needs a repo.
Normalize fixture paths with `cygpath -m` when available, for Node on Windows.

## Decoy agents root

`tests/lib/harness.sh` points `AGENTS_MAIN_ROOT` at a stub tree, so a tool reached through it fails.
Call `root_decoy_use_real_main_root` only in a test that must read the real main worktree and that the `bin/check-root-names.sh` classification table lists.
Keep build caches under the OS temp area via `tests/lib/test-cache-base.js`, never under `$HOME`.
The run root, the command guard and worktree change detection: `docs/architecture/claude-code/test-command-guard.md`.

## Disable git hooks in fixture repos

Set `core.hooksPath` to `/dev/null` in every fixture repo before anything runs in it; set it on the line after `git init`.
When repos are made by copying an existing `.git`, set it once in the template repo, never per copy.

## LOCAL_SKILL_MD vs SKILL_MD

Use `LOCAL_SKILL_MD` (the worktree copy) to assert changes made in the current worktree.
Use `SKILL_MD` (the deployed `$HOME/.claude/` copy) only when the case verifies the deployment symlink itself.
