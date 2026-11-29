# agents Repository Development Conventions

Conventions that apply only when working **inside the agents repository itself**
(editing skills, hooks, rules, agents, bin, or docs of this repo). Not loaded
globally; consult on demand via the pointer in `CLAUDE.md`.

## bin/ node-misinvocation guard envelope

Background: an extensionless `bin/` bash script launched with `node` instead of
bash used to collapse into a bare `SyntaxError` with rc=1 and empty stdout, which
a caller could not tell apart from "the variable was simply unset" (#1532). So
that the mistake is self-detected at run time, the affected scripts carry a
polyglot envelope — valid bash and valid JavaScript at once — of 12 lines after
the shebang plus 2 lines at end of file.

Five scripts carry it: `bin/get-config-var`, `bin/confirm-off`,
`bin/resolve-session-id`, `bin/resolve-worktree-path`, `bin/is-github-dotcom-remote`.

**Permanent syntax reservation**: the bodies of those five must never contain the
two-character block-comment terminator (an asterisk followed by a slash). The
JavaScript block comment opened by the envelope head is closed only by the last
line of the file; closing it early makes everything after it parse as JavaScript
and `node --check` fails. The constraint applies inside comments and prose too.

**Shape of the diagnostic**: it is written only through
`require("fs").writeSync(2, ...)`, and the process ends naturally after setting
`process.exitCode = 70` — never via `process.exit()`. The reason is that
`process.stderr.write` can be asynchronous depending on the environment, and
forcing exit right after an asynchronous write can drop the diagnostic itself
(behavior stated explicitly in the Node.js documentation). Reverting to
`process.stderr.write` is prohibited. EAGAIN is retried up to a bound, any other
error gives the diagnostic up — the contract is that exit code 70 always survives.

**What breaks when this is violated**: `node --check bin/<name>` (syntax
reservation) and `tests/bin/fix-1532-node-guard-*.sh` (envelope shape, the diagnostic,
and byte-level invariance of the bash side).

**When editing**: changing the head or tail means updating all five at once with
an identical byte sequence (isomorphism check G1 fails otherwise), and updating
`HEAD_LINES` / `TAIL_LINES` / `ENVELOPE_LINES` in
`tests/fix-1532-node-guard/common.sh` to the new measured geometry. The in-file
comment is deliberately two lines and points here — this document is the only
place the mechanism is explained, so it must not be restated in the five scripts.
Extending the
set means adding the new target to `TARGETS` in
`tests/fix-1532-node-guard/common.sh` and adding one more dispatcher at
`tests/bin/fix-1532-node-guard-<name>.sh` (coverage check G6 fails otherwise).

## JavaScript lint

Background: write-code's JavaScript lint recipe needs an ESLint that every
worktree can run without a global install, and the repo had no ESLint config
(#2739). `eslint.config.js` at the repo root now defines the rules, and
`bin/run-eslint` is the single entry point.

**Usage**: `node bin/run-eslint <path>...` — files or directories, several at
once. Exit 0 means no errors (warnings do not fail), 1 means lint errors, 2 means
a usage or ESLint API failure. A file the config does not cover prints
`eslint not applicable — check skipped (...)` instead of failing.

**Side effect — lazy `npm ci`**: on the first run in a worktree, or whenever
`package-lock.json` changes, the wrapper runs `npm ci --ignore-scripts` and
creates `node_modules/` in that worktree (git-ignored). Auto-install happens
only inside the agents repository; another repository must opt in with
`RUN_ESLINT_PROVISION=1`, otherwise the wrapper prints
`eslint not found — check skipped (...)`.

**Versions**: `package.json` (exact pins) and `package-lock.json` are the source
of truth for the ESLint toolchain; change versions there, never in the wrapper.

## Where session state files live

Control files (JSON, counters, markers) go to `<WORKFLOW_STATE_DIR>/<sid>.control/`, prose artifacts to `WORKFLOW_PLANS_DIR`; register every new name in `hooks/lib/plans-artifact-registry.json` with its retention class — the commit gate reads that file from the tree being committed, so the registration and its first use can share one commit. Policy: `docs/architecture/claude-code/state-dirs.md`.
Tests must never reach the live state root: `bin/check-plans-dir-isolation.sh` gates this at pre-commit and in CI (rules: `rules/test/fixture-isolation.md`).

## Consolidated test suites: shared harness, sourced fragments

Background: a hook that accumulates cases over many issues ends up with one test
file per issue, and each file carries its own private copy of the same harness —
fixture builders, payload assembly, decision helpers. Thirteen files targeted
`hooks/enforce-worktree.js` that way. The duplication costs tokens on every read
and makes a harness fix a thirteen-place edit.

The shape that replaces it: a shared harness (`tests/lib/<name>-harness.sh`) plus fragments
in `tests/<cat>/<name>/`, run through independent entrypoints `tests/<cat>/<name>-<group>.sh`
that each source the fragments one table assigns to them (`tests/lib/<name>-groups.sh`).
The `main-enforce-worktree-guard` suite is the reference implementation: five entrypoints
(`tests/hooks/main-enforce-worktree-guard-<group>.sh`, `tests/lib/mewg-harness.sh`,
`tests/lib/mewg-groups.sh`), split so each run fits the per-test timeout. Static checks in the
table module fail when the fragment set, the table and the entrypoints disagree.

**Fragments are deliberately not runnable on their own.** `tests/run-all.sh`
enumerates the files directly in the six canonical categories (hooks, bin,
skills, agents, install, tests) whose names match a supported entry of the
test language registry (`docs/architecture/claude-code/test-language-registry.md`)
— a missing launch tool (pwsh, uv) makes that file SKIP (exit 77) rather than
FAIL — and the match never crosses `/`, so a fragment
nested under `tests/<cat>/<name>/` is invisible to the runner while the
entrypoints at `tests/<cat>/<name>-<group>.sh` are not. That is the mechanism that keeps
each case counted exactly once. A fragment has no harness of its own and fails
immediately if invoked directly.

**Fragment-local helpers and variables carry a short prefix** (`hb_`, `wl_`,
`br_`, …). Every fragment is sourced into the same shell, so an unprefixed name
silently overwrites a sibling's.

**The gate when consolidating is case-identifier preservation.** Capture the
`PASS: ` / `FAIL: ` / `SKIP: ` lines before and after and compare them as
multisets; they must match. When a suite is split across entrypoints, compare the union of
all entrypoints' lines against the pre-split capture. Normalize embedded temp paths first — an identifier
that interpolates a per-run temp directory never matches verbatim. A case that
changes wording is a case that silently stopped being the case it was.

**Deciding not to consolidate is a recordable decision.**
`bin/audit-tests.sh --dup-groups` lists files sharing a `# Tests:` group; tag a
file that stays separate on purpose with `dup-group-keep:<reason>` (`cross-hook`,
`distinct-layer`, `time-hard-limit`; `size-hard-limit` survives on existing files only,
since a size HARD target is now split and appended to). Scope and tag vocabulary:
`skills/_shared/test-design.md`.

## Where shared on-demand md files live

An md file read on demand by more than one skill, agent definition or script goes in `skills/_shared/`; `agents/` holds no md other than agent definitions (`agents/<name>.md`) and their private fragment folders (`agents/<name>/`).
Reference a shared file by its repo-relative path `skills/_shared/<name>.md`, never by a bare `lib/<name>.md`; a subagent cannot expand `$VAR`, so an agent definition spells the path from the repository root.
Line limits follow the prompt kind, whose numbers `hooks/lib/size-limits.js` owns.
