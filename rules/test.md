---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Testing

## Test Writing

Never write or edit test files directly in the main conversation.

## Test Language

Write a test in the same language as the code it tests.
The supported languages and their file names: `docs/architecture/claude-code/test-language-registry.md`.

| Case | Treatment | `Tags:` declaration |
|---|---|---|
| The test inspects the code as text only and never executes it | Exception — any language | `test-lang-exception:text-only` |
| The test checks symmetry across languages | Exception — any language | `test-lang-exception:symmetry` |
| The target is not code (documentation, configuration) | Outside the principle | none — not judged |
| One end-to-end run crosses processes | Write it in the entry point's language | `test-lang-exception:e2e` |

The gate and the allowed values: `docs/architecture/claude-code/case-marker-gate.md`.
When moving or splitting an existing test, trim or `git mv` the source before writing the new file, and commit both together.

## Test Fixture Isolation

Keep a test's side effects inside its own temp directory: [test/fixture-isolation.md](test/fixture-isolation.md).

## Static Content of Prompts and Docs

Never write a test that matches the wording, keywords, or line count of a prompt file or doc (`skills/**/SKILL.md`, `agents/*.md`, `rules/**`, `docs/**`).
Test the behaviour of the code that consumes the file.
The only exit from the `bin/check-prose-read.sh` block is the user-approved WORKFLOW_OFF.
Put a machine-checkable contract between a prompt or doc and its code into `bin/check-md-contracts.sh`: [md-contracts-check.md](../docs/architecture/claude-code/md-contracts-check.md).

## Repository Root Names in Tests

The root names a test may use and the decoy tree it runs against: [root-names.md](../docs/architecture/claude-code/root-names.md).

## Test Coverage Review

After writing test code, run `/review-tests`.
WF-CODE-5 (`/write-code`) is blocked until `write_tests` and `review_tests` are both complete or both skipped.
After re-editing a staged test or the detail plan, re-run `/review-tests` before commit.
An implementation-only change needs no re-run.
Skip both gates with `echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: {reason}>>"`.
Review has no skip sentinel of its own.

## Test Execution Timeout

Run every test with a timeout (default **120 seconds**).
Portable `run_with_timeout` wrapper: [test/macos-timeout.md](test/macos-timeout.md).
A test file's time budget: the `test-time` row of [coding/file-split.md](coding/file-split.md).
Keep its HARD below the kill limit of `tests/run-all.sh` (the registry `timeoutSeconds`: 180 s, none for bash).

## Testing with `claude -p`

Before spawning `claude -p` in a test: [test/claude-e2e.md](test/claude-e2e.md).

## Installer Testing

Silent installer test patterns: [test/installer.md](test/installer.md).

## Test Layer Selection (TL1 … TL5)

Choose the layer from the failure to catch, not from the size or kind of the component:

1. Name the failure the check must catch.
2. List what must be real for the test to go red on that failure.
3. Put the check in the lowest-numbered layer that provides all of it.

| Layer | What the check needs |
|---|---|
| TL1 | The code alone, with I/O mocked (unit / narrow integration) |
| TL2 | Real CLI, files, and fixtures, but not the full host environment (broad integration) |
| TL3 | The full host environment, with the worktree alone; e.g. one hook or skill via real `claude -p`, or a session before/after `/compact` or `--resume` |
| TL4 | A separate evaluation repo writable on GitHub; e.g. workflow-init → Final Report, including PR creation and merge |
| TL5 | A separate docker / VM / machine; e.g. client-server communication, microservices integration with API |

- Split TL3–TL5 only by the environment the check requires.
- Repos a test creates under temp (including a local bare remote) and real GitHub reads stay TL3.
- TL4 needs another repo as a GitHub write target.
- A check whose required environment is available but not automated stays that layer's gap; never push it to a higher layer.
- Never decide the layer by billing; stop cost with a per-layer switch (default off).
- Use "E2E" only for a TL4-or-above test that drives multiple steps.

### Test file naming by layer

- **TL1 / TL2** (always run): name by subsystem (`feat-`, `fix-`, `cc-`, `bin-`, `enforce-`, …) without a layer prefix.
  - Record the layer in `# Tags:`.
- **TL3** (switch-gated): `TL3-<category>-<name>`, e.g. `TL3-hook-workflow-mark`.
- **TL4 / TL5** (switch-gated): `TL4-<name>`, `TL5-<name>`.
- `RUN_TL3` switches TL3 only.
- The TL4 test switch is decided in #1543.
- Prepare the TL5 switch and runner with the first TL5 test.
- Never put an issue number in a TL3/TL4/TL5 filename: retire policies keyed on `feature-<N>` would delete it after the issue closes.

### Closest-to-action verification

After a TL2 fallback, verify the residual gap at the closest workflow point before the action becomes irreversible (commit / merge / install).
`bin/check-verification-gate.sh` does this in the `<<WORKFLOW_USER_VERIFIED>>` preflight (`skills/_shared/user-verified.md`).
It asks only when `RUN_TL4=on` and a staged file matches a risk category.
When off, it only logs the category.

### Risk categories (SSOT)

`bin/check-verification-gate.sh` owns the risk category list.

## PowerShell Testing Scope

| Scope | Where to verify |
|---|---|
| Pure PS logic, string handling, Pester assertions | `pwsh` on macOS/Linux — required before merge |
| `$PSNativeCommandUseErrorActionPreference`, `StrictMode`, `Join-Path` separator | `pwsh` on macOS/Linux — covered |
| Windows-only APIs (registry, `winget`, `%APPDATA%`, drive letters, COM/WMI) | Windows native only |

Add a `# TL3 gap` block, naming what was not run and why, only for a check the current environment allows but that is not automated or run.
A check that needs another machine / VM / docker is TL5, not a gap; still write in the test what was not run and why.

### TL4 aspiration

Full-pipeline TL4 (workflow-init → Final Report) is not implemented (#1543).
Until then, follow `## Acceptance Criteria for claude -p Tests` of [test/claude-e2e.md](test/claude-e2e.md).
