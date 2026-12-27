> Shared reference for `skills/write-tests` (WT-1) and `skills/review-tests` (RT-0a).

## Priority Tiers

Classify a gap by the test-gap item of `skills/_shared/severity.md`; read it first.

## Test Case Categories

Use the categories as design viewpoints.
Only the test demand of `## Reporting minimum` in `skills/_shared/review-criteria.md` decides whether a test is required.

- **Normal cases**: expected inputs and typical usage
- **Error cases**: invalid inputs, missing resources, permission errors
- **Edge cases**: boundary values and unexpected-but-valid inputs
  - Numeric: 0, negative, `MAX_INT`, off-by-one
  - String: empty, `null`, single character, extremely long
  - Collection: empty, single element, duplicates
  - File/path: non-existent, empty file, special characters in name
- **Idempotency cases**: re-running gives the same result without side effects
  - File/config: no duplicate entries, identical template output
  - Cleanup: removing an already-removed target does not error
- **Security cases**: adversarial input on the paths the threat boundary handles `in` (`## Threat boundary` of `skills/_shared/review-criteria.md`)
  - Secret leakage: secrets never appear in output, logs, temp files, or error messages
  - Input injection: untrusted or agent-written CLI args, file paths, and shell metacharacters are rejected or quoted before a command consumes them
  - Permission: an operation stays within the functionality, permissions and autonomy the task needs
    - A high-impact action waits for a human
  - Prompt injection: untrusted input does not override system instructions or trigger unintended tool calls
  - Security idempotency: re-running a permission grant or secret rotation does not escalate privileges or leave duplicate entries
- **Classifier / guard cases**: cover every verdict (allow/block, read/write, match/miss), not only the one the change targets, including the allow path on sanctioned input.
- **Config-dependent branches**: set the env/config value (e.g. `CONFIRM_*`) explicitly for every branch under test; never rely on the ambient `.env`.

## Security vs Test Compatibility

- Never weaken new security to preserve old tests; update the tests.

## Test File Naming

- Place each test at `tests/<category>/<branch-type>-<branch-name>.<ext>`, with `/` in the branch name replaced by `-`.
- Example: `fix/ssh-keys` exercising a PowerShell install script → `tests/install/fix-ssh-keys.Tests.ps1`.
- `<category>` is the first path segment of the primary file under test: `hooks/`, `bin/`, `skills/`, `agents/`, `install/`, or `tests/`.
- Direct work on main: `tests/<category>/main-<name>.<ext>`.
- Multiple files per feature: add a suffix (e.g., `feature-claude-rules-global`).
- `tests/lib/`, `tests/fixtures/`, `tests/_archive/` and `tests/run-all.sh` are shared infrastructure, outside the category rule.
- Write the test in the language of the code under test (`rules/test.md` "Test Language").
- Match the file name to a `supported` entry's `patterns` in `hooks/lib/test-language-registry.json`.

## Test Layer Selection

Pick the lowest layer that can fail when the code under test is broken.

| Layer | What it must catch |
|---|---|
| Static (schema / lint / types) | Config file structure errors, typos in known schemas |
| Unit | Pure logic of a single function with all I/O mocked |
| Narrow integration | Module reads real config files / env vars / fixtures |
| Broad integration | Real subprocess, real filesystem, real plugin/hook registration |
| Smoke (post-install) | Actual wiring in the real environment |

### Mandatory integration or E2E coverage

Write a required test at the integration or E2E layer, not just unit, when the change touches any of these:

- **Configuration files**: load the real file and assert the feature activates.
  - Consider a static schema test.
- **Hook / plugin / event-handler registration**: verify the hook fires in the real host with a TL3 test ([rules/test/claude-e2e.md](../../rules/test/claude-e2e.md)).
- **Subprocess boundaries**: spawn the real CLI and assert on stdout, stderr, exit code and side-effect files.
- **Cross-module wiring** added or modified (DI, routing, event bus).
- **Regression for a bug that slipped past unit tests**: put the test at the layer that would have caught it.

### Fail-before-fix (BUGFIX sessions only, mandatory)

- On a `fix/*` branch, write tests for the broken behavior and confirm they fail BEFORE the fix, then confirm they pass after it.
- Never skip `write_tests` or `review_tests` in a BUGFIX session.

### TL2 fallback — required gap documentation

- When you choose TL2 for a check TL3 could verify, add a `# TL3 gap (what this test does NOT catch):` block to the file header.
- List in it each observable behavior only a TL3 run would show, one `# - ` line each.
- End it with `# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: <category-token>.`
- A test file without the block claims full TL3 coverage.
  - `/review-tests` challenges a TL1/TL2 test that lacks it and matches a risk category.

### Deciding whether to write an integration test

Write one when the unit tests would still pass after someone deleted the registration, misplaced the config key, or renamed the event.

## Required Frontmatter

Every test file under `tests/<category>/` carries `# Tests:` and `# Tags:` within the first 10 lines, right after the shebang and filename comment.
Write each on one line, however long, with the language's registry `commentPrefix` (shown with `#`).

- `# Tests: <path1>, <path2>`: repo-relative source paths with forward slashes.
  - Each path matches `^[A-Za-z0-9._/-]+$`: no spaces, parentheses, CLI flags, or globs.
  - A file retires when every path in it is gone.
  - With case markers in a language with `caseEmbedRules`, each case retires with its marker's target.
  - For 2 or more paths in a new test, write case markers: `skills/_shared/test-design/case-markers.md`.
- `# Tags: <kw1>, <kw2>`: kebab-case keywords.
  - `pwsh-required`: exercises PowerShell-specific behavior.
    - Re-verify under pwsh before merge.
  - `pwsh-not-required`: mentions `powershell` only in comments or docs.
  - `dup-group-keep:<reason>`: shares a `# Tests:` group on purpose.
    - Reasons are in `test-design/append-vs-new.md`.
- `# Serial: <reason>` (optional, right after `# Tags:`, reason non-empty): `tests/run-all.sh` runs the file alone.
  - Add it when the test writes into the real repo tree, mutates global git config, depends on execution order, or measures time.
  - At line 11 or later it is never read, and the test runs in the parallel lane.

## Scope Classification

- Put `scope:issue-specific` or `scope:common` in the `# Tags:` of every new or edited test file.
- `feature-NNN-*` (numeric issue ID) is `scope:issue-specific`.
- Every other file name is `scope:common`.
- Existing files need no backfill.

## Size Limits

- Limit: kind `code` of the generated Size limits table in `rules/coding/file-split.md`.
  - `tests/_archive/` is exempt.
- Split into a sibling `tests/<category>/<name>/` folder with a dispatcher file in the same language.

## Test Naming Convention (new tests only)

- Use `<area>-<issue-or-feature>-<topic>` as the `<name>` of the language's registry `newFileNameShape`.
- `<area>` is `feature`, `fix`, `refactor`, `unit`, or `main`.
- Never rename existing files.

## Static Prose Tests Are Prohibited

Never match the wording, keywords, or line count of a prompt file or doc; test the consuming code's behaviour (`rules/test.md` "Static Content of Prompts and Docs").

## False-Green Detection

Never write a test that passes whatever the code does:

1. A test function or block with no assertion.
2. An assertion whose `want` and `got` are the same literal: `assert_eq name "x" "x"`.
3. `pass "..."` without checking an exit code.

`bin/check-false-green.sh` fails on item 2 and only warns on a bare `pass`, false positives included.
Check items 1 and 3 yourself.

## Detail files

- **Parser / regex / allowlist targets**: `skills/_shared/test-design/parser-regex-tests.md`.
- **Security / guard / classifier fixes**: `skills/_shared/test-design/protection-fix-tests.md`.
- **Where a planned case goes**: `skills/_shared/test-design/append-vs-new.md`.
