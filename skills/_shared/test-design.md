> Shared reference for `skills/write-tests` and `skills/review-tests`. Read explicitly by write-tests WT-1 and review-tests RT-0a.

## Priority Tiers

Classify a gap by the test-gap item of `skills/_shared/severity.md`; Read it first.

## Test Case Categories

Use the categories as viewpoints for designing tests; whether a test is required is decided only by the test demand of `## Reporting minimum` in `skills/_shared/review-criteria.md`.

- **Normal cases**: Expected inputs and typical usage
- **Error cases**: Invalid inputs, missing resources, permission errors
- **Edge cases**: Boundary values and unexpected-but-valid inputs
  - Numeric: 0, negative, `MAX_INT`, off-by-one
  - String: empty `""`, `null`, single character, extremely long
  - Collection: empty array/list, single element, duplicates
  - File/path: non-existent, empty file, special characters in name

- **Idempotency cases**: Re-running the same operation produces the same result without side effects
  - File/config: re-running doesn't duplicate entries (e.g., same line appended twice to `.bashrc`), template generation produces identical output
  - Cleanup: deletion/uninstall of already-removed targets doesn't error

- **Security cases**: Verify that the threat boundary holds under adversarial input; test the paths it handles `in` (`## Threat boundary` of `skills/_shared/review-criteria.md`)
  Source: OWASP Top 10 for LLM Applications 2025 (LLM01–LLM10), OWASP Top 10 for Agentic Applications (ASI)
  - Secret leakage: secrets never appear in output, logs, temp files, or error messages (LLM02 Sensitive Information Disclosure)
  - Input injection: untrusted or agent-written CLI args, file paths, and shell metacharacters are rejected or quoted before a command consumes them (LLM05 Improper Output Handling; CWE-78, CWE-22)
  - Permission: an operation stays within the functionality, permissions and autonomy the task needs; a high-impact action waits for a human (LLM06 Excessive Agency)
  - Prompt injection: inputs from untrusted sources do not override system instructions or trigger unintended tool calls (LLM01 Prompt Injection, ASI01)
  - Security idempotency: re-running security-relevant operations (e.g., permission grants, secret rotation) does not escalate privileges or leave duplicate entries (extension of Idempotency cases)
- **Classifier / guard cases**: when the unit yields one of several verdicts (allow/block, read/write, match/miss), cover every verdict — not only the one the change targets. The non-targeted verdict on sanctioned input is the CPR-ORTH symmetric counterpart of the targeted-reject case; omitting it ships false-positive over-blocking (origin: #1425).
- **Config-dependent branches**: when behavior branches on an env/config value (e.g. `CONFIRM_*`, feature flags), the test must set that value explicitly for every branch under test, never rely on the ambient `.env`'s current value — an unpinned value silently flips the verdict under test (origin: #1133 CONFIRM_DETAIL=off masked a guard-refusal assertion).

## Security vs Test Compatibility

- Never weaken new security to preserve old tests — update the tests instead.

## Test File Naming

Place each test under its category, then name the file after the branch, replacing `/` with `-`:

```
tests/<category>/<branch-type>-<branch-name>.<ext>
```

- `<category>` is the top-level tree the primary subject-under-test lives in — one of the six canonical dirs: `hooks/`, `bin/`, `skills/`, `agents/`, `install/`, `tests/` (derived from the first path segment of the file the test exercises, matching its `# Tests:` frontmatter).
- `feature/claude-rules` exercising a bash hook → `tests/hooks/feature-claude-rules.sh`
- `fix/ssh-keys` exercising a PowerShell install script → `tests/install/fix-ssh-keys.Tests.ps1`
- main direct work: `tests/<category>/main-<name>.<ext>`
- Multiple files per feature: add a suffix (e.g., `feature-claude-rules-global`)
- `tests/lib/`, `tests/fixtures/`, `tests/_archive/` and `tests/run-all.sh` are top-level shared test infrastructure — not categories, not subject to the `tests/<category>/` placement rule. `tests/lib/` follows the same adjacent-`lib/` naming as `hooks/lib/` and `bin/lib/`; `tests/run-all.sh` is the test runner entry point whose path is a provenance-identity contract.
- Language: the language of the code under test (`rules/test.md` "Test Language").
- File name per language: match a `supported` entry's `patterns` in `hooks/lib/test-language-registry.json` (`docs/architecture/claude-code/test-language-registry.md`).

## Test Layer Selection

Follow Martin Fowler's narrow/broad integration distinction and Kent C. Dodds'
Testing Trophy: pick the lowest test layer that can actually fail when the code
under test is broken.

| Layer | What it must catch |
|---|---|
| Static (schema / lint / types) | Config file structure errors, typos in known schemas |
| Unit | Pure logic of a single function with all I/O mocked |
| Narrow integration | Module reads real config files / env vars / fixtures |
| Broad integration | Real subprocess, real filesystem, real plugin/hook registration |
| Smoke (post-install) | "Is it actually wired up in the real environment?" |

### Mandatory integration or E2E coverage

When a test is required, write it at the integration or E2E layer (not just unit) when the change
touches any of the following — unit tests are structurally blind to these failure modes:

1. **Configuration files** (`settings.json`, YAML, TOML, etc.) — load the real
   file and assert the feature activates. Consider schema validation as a static
   test.
2. **Hook / plugin / event-handler registration** — verify the hook fires in
   the real host: a TL3 test that runs the real `claude -p` and exits 77 (skip)
   when `RUN_TL3=off` ([rules/test/claude-e2e.md](../../rules/test/claude-e2e.md)).
3. **Subprocess boundaries** — spawn the real CLI and assert on
   stdout/stderr/exit code/side-effect files.
4. **Cross-module wiring** added or modified (DI, routing, event bus).
5. **Regression for a bug that slipped past unit tests** — the regression test
   must live at the layer that would have caught it.

### Fail-before-fix (BUGFIX sessions only, mandatory)

For BUGFIX sessions (`fix/*` branch), tests must be written and run BEFORE the implementation:
- Write tests that target the broken behavior → confirm they fail.
- Write the fix → confirm tests now pass.
- This fail-before-fix evidence is enforced by the workflow gate: `write_tests` and `review_tests` cannot be skipped in BUGFIX sessions.

### TL2 fallback — required gap documentation

Test-layer tokens are `TL1`–`TL5` (see `rules/test.md` "Test Layer Selection"); the `TL` prefix avoids collision with the local `L1:`/`L2:` case labels used inside individual test scripts.

When you choose TL2 for a check that TL3 could verify, you MUST add a `# TL3 gap` block to the test file header documenting what TL3 would additionally verify. Template:

    # TL3 gap (what this test does NOT catch):
    # - <observable behavior 1 that a TL3 run would exhibit>
    # - <observable behavior 2 ...>
    # Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
    # via bin/check-verification-gate.sh category: <category-token>.

A test file without a `# TL3 gap` block is treated as a claim of full TL3 coverage. `/review-tests` will challenge TL1/TL2 tests lacking this block when the file matches a risk category.

### Deciding whether to write an integration test

Ask: *"If someone deleted the registration / misplaced the config key / renamed
the event, would my unit tests still pass?"* If yes, a unit test is not enough.

## Required Frontmatter

Every test file under `tests/<category>/` (excluding `tests/_archive/`) must carry exactly two single-line
headers within the first 10 lines, right after the shebang and filename comment (shown with `#`; write the language's registry `commentPrefix`):

- `# Tests: <path1>, <path2>` — comma-separated repo-relative source paths (forward slash). Used by `bin/audit-tests.sh` for staleness checks and by Tier 2 semantic selection. Each token must match `^[A-Za-z0-9._/-]+$` (no spaces, parentheses, CLI flags, or globs). `bin/check-test-frontmatter.sh` enforces this as a HARD pre-commit check; path non-existence is WARN only. `# Tests:` is the retirement filter for files without case markers (target survival: file retires when every `# Tests:` target is gone). For marker-bearing files in a language whose registry entry names `caseEmbedRules` (bash today), retirement is per-case (case retires when its marker's target is gone) and `# Tests:` is not a survival signal; other languages retire whole files by `# Tests:` until #2502.
  - Case marker writing rules (hard-gated for new multi-path tests, in every language with a reader): `skills/_shared/test-design/case-markers.md`.
- `# Tags: <kw1>, <kw2>` — comma-separated kebab-case keywords. Used by the LLM Tier 2 matcher in `skills/run-tests/SKILL.md`.

Both lines are **single-line** — no multi-line blocks, no YAML-style `- ` continuation. Long lines are acceptable; parsers rely on single-line format.

- Recognized `# Tags:` values (non-exhaustive): `pwsh-required` — this file exercises PowerShell-specific behavior and must be re-verified under pwsh before merge. `pwsh-not-required` — explicit opt-out for files that mention `powershell` only in comments or docs.
- `dup-group-keep:<reason>` — this file shares a `# Tests:` group reported by `bash "$AGENTS_MAIN_ROOT/bin/audit-tests.sh" --dup-groups` and stays separate on purpose. Reasons: `cross-hook`, `distinct-layer`, `time-hard-limit`; `size-hard-limit` is past vocabulary, kept on existing files only (`test-design/append-vs-new.md`).

- `# Serial: <reason>` — optional third header, single line, placed immediately after `# Tags:`, with a non-empty reason. It declares that `tests/run-all.sh` must run this file alone rather than in a parallel lane (writes into the real repo tree, mutates global git config, depends on execution order, timing-sensitive measurement). It is the SSOT for that decision — the runner never guesses.
- Write it within the first 10 lines (the registry's `headerMaxLines`). A `# Serial:` line at line 11 or later is never read, and the test runs in the parallel lane.

## Scope Classification

- Filename convention classifies test files:
  - `feature-NNN-*` (numeric issue ID after `feature-`) = `scope:issue-specific`
  - All other files = `scope:common`
- Recognized `# Tags:` values: `scope:issue-specific`, `scope:common`.
- New or edited test files MUST include `scope:issue-specific` or `scope:common` in their `# Tags:`.
- Existing files without this tag are classified by filename convention; backfill of existing files is not required.

## Size Limits

- Same limits as code files: kind `code` of the generated Size limits table in `rules/coding/file-split.md`.
- Split mechanism: same as code — `tests/<name>/` sibling folder with a dispatcher file in the same language. See `rules/coding/file-split.md`.
- Canonical split example: `tests/hooks/main-workflow-skip-sentinels/` (PR #867).
- `tests/_archive/` is excluded from size checks.

## Test Naming Convention (new tests only)

New test files take `<area>-<issue-or-feature>-<topic>` as the `<name>` of their language's registry `newFileNameShape`, where `<area>` is one of `feature`, `fix`, `refactor`, `unit`, `main`.

Existing files are NOT renamed — `git blame` continuity is preserved. Frontmatter handles semantic grouping via `# Tags:`.

## Static Prose Tests Are Prohibited

Never match the wording, keywords, or line count of a prompt file or doc; test the consuming code's behaviour (`rules/test.md` "Static Content of Prompts and Docs").

## False-Green Detection

False-green tests (tests that always pass regardless of code state) are forbidden.
The following patterns are detected by `bin/check-false-green.sh`.

### Forbidden patterns

1. Empty test function/block with no assertions.
2. Assertion where `want` and `got` are the same literal: `assert_eq name "x" "x"` (both sides hardcoded).
3. Calling `pass "..."` without checking an exit code (unchecked pass).

### Scope of bin/check-false-green.sh

Grep-based detection. Pattern 2 is a hard failure (FALSE-GREEN, exit code 1). Bare `pass`
near the start of a line is a WARN (exit code 0). Patterns 1 and 3 (requiring AST analysis)
are future work.

The bare-pass WARN includes false positives (e.g. the `pass()` function definition line),
so it is not a hard CI failure.

### Background

Motivated by 11 dead assertions found and fixed after the fact in PR #865.
Applying the false-green detector at authoring time prevents recurrence.

## Detail files

- **Parser / regex / allowlist targets**: `skills/_shared/test-design/parser-regex-tests.md` — Table-Driven Tests and Mutation Probe patterns.
- **Security / guard / classifier fixes**: `skills/_shared/test-design/protection-fix-tests.md` — Protection Fix Patterns 1–4.
- **Where a planned case goes**: `skills/_shared/test-design/append-vs-new.md` — append to an existing test file or create a new one (append-by-default rule).
