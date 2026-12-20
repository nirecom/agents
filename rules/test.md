---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Testing

## Test Writing

Do not write or edit test files directly in the main conversation.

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
When moving or splitting an existing test, trim or `git mv` the source before writing the new file, and commit both together: a finding the source's `HEAD` already had then passes.

## Test Fixture Isolation

See [test/fixture-isolation.md](test/fixture-isolation.md) for keeping a test's side effects inside its own temp directory.

## Static Content of Prompts and Docs

Never write a test that matches the wording, keywords, or line count of a prompt file or doc (`skills/**/SKILL.md`, `agents/*.md`, `rules/**`, `docs/**`).
Test the behaviour of the code that consumes the file, never its prose.
`bin/check-prose-read.sh` (edit time and pre-commit) blocks a new prose read; the only exit is the user-approved WORKFLOW_OFF.
A machine-checkable contract between a prompt or doc and its code goes into `bin/check-md-contracts.sh`, never into a test: [md-contracts-check.md](../docs/architecture/claude-code/md-contracts-check.md).

## Repository Root Names in Tests

See [root-names.md](../docs/architecture/claude-code/root-names.md) for the repository root names a test may use and the decoy tree it runs against.

## Test Coverage Review

After writing test code, run `/review-tests`. WF-CODE-5 (`/write-code`) is blocked until both `write_tests` and `review_tests` are complete or both are skipped.

`/review-tests` records a review-scope fingerprint (staged tests, merge-incoming (index equals MERGE_HEAD) excluded, plus the detail-plan hash) at sentinel-emission time — re-editing a staged test or the detail plan after a passing review forces re-review before commit.
An implementation-only change leaves `/review-tests` fresh; with no staged test and no completed detail step it skips as `no-tests`.
A re-review reads only the changed tests and lists the other staged tests as a paths-only inventory; otherwise it reviews every staged test in full, with REASON `detail-changed`, `large-change`, `no-record`, or `explicit-rereview` (vocabulary SSOT: `hooks/workflow-gate/review-scope-delta.js`).

Skip path: `echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: {reason}>>"` symmetrically waives both gates (no separate skip sentinel for review).

## Test Execution Timeout

Always run tests with a timeout (default **120 seconds**). Tests that hang block the entire workflow.
`tests/run-all.sh` kills a JS test file at its registry `timeoutSeconds` (180 s).
A test file's time budget is the `test-time` row of [coding/file-split.md](coding/file-split.md); its numbers live there only.
Keep the budget's HARD below the kill limit, so the design budget fires before the hang stop.

See [test/macos-timeout.md](test/macos-timeout.md) for the portable `run_with_timeout` wrapper (macOS-compatible).

## Testing with `claude -p`

See [test/claude-e2e.md](test/claude-e2e.md) for precautions when spawning `claude -p` in tests.

## Installer Testing

See [test/installer.md](test/installer.md) for silent installer test patterns (async completion, variable install paths, silent failure, idempotency).

## Test Layer Selection (TL1 … TL5)

Layer tokens are prefixed `TL` (Test Layer) so they are greppable without colliding with the local `L1:`/`L2:`/`L3:` case labels that individual test scripts use as within-file scenario markers.

Each layer makes real something the layers below fake or lack, so it catches failures on which their tests stay green.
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
| TL5 | A separate docker / VM / machine; e.g. client - server communication, microservices integration with API |

- Split TL3–TL5 only by the environment the check requires.
- Repos a test creates under temp (including a local bare remote) and real GitHub reads stay TL3; TL4 applies only when another repo is needed as a GitHub write target.
- A check whose required environment is available but is not automated yet stays that layer's gap; never push it to a higher layer.
- Billing does not decide the layer: TL3 and TL4 both use `claude -p`; stop cost with a per-layer switch (default off).
- Use "E2E" only for a TL4-or-above test that drives multiple steps; one hook run via `claude -p` is not E2E.

### Test file naming by layer

- **TL1 / TL2** (default, always-run): named by subsystem (`feat-`, `fix-`, `cc-`, `bin-`, `enforce-`, …). No layer prefix. Layer is recorded in `# Tags:`.
- **TL3 / TL4 / TL5** (real-environment, switch-gated): carry a layer prefix — `TL3-<category>-<name>` (e.g. `TL3-hook-workflow-mark`, `TL3-installer-…`), `TL4-<name>` (e.g. `TL4-workflow-…`), `TL5-<name>`. The prefix marks the gated expensive tiers so they are visible in `ls tests/` and greppable as a group.
- `RUN_TL3` switches TL3 only; the TL4 test switch is decided in #1543; prepare the TL5 switch and runner when the first TL5 test is made.
- Never embed an issue number in a TL3/TL4/TL5 filename: retire policies key on `feature-<N>` names and would delete permanent coverage after the issue closes.

### Closest-to-action verification

When a TL2 fallback is taken, verification of the residual gap MUST happen at the closest workflow point before the action becomes irreversible (commit / merge / install). The `bin/check-verification-gate.sh` classifier runs as preflight inside the `<<WORKFLOW_USER_VERIFIED>>` emission protocol (`skills/_shared/user-verified.md`) and fires an `AskUserQuestion` (before commit or merge) only when `RUN_TL4=on` and the staged file set matches a risk category (when `RUN_TL4=off`, the ask is suppressed and categories are logged only).

### Risk categories (SSOT)

The authoritative list of risk categories lives in `bin/check-verification-gate.sh` — its stdout records both the category token and the question text. Do not duplicate the list here. Current categories: `pwsh-required`, `hook-registration`, `skill-orchestration`, `installer`, `merge-base-suspect`.

## PowerShell Testing Scope

`.ps1` / `.Tests.ps1` files that do not touch Windows-only APIs (registry, `winget`, drive letters, Windows-exclusive COM/WMI) can and should be exercised locally on macOS/Linux with `pwsh`.

| Scope | Where to verify |
|---|---|
| Pure PS logic, string handling, Pester assertions | `pwsh` on macOS/Linux — required before merge |
| `$PSNativeCommandUseErrorActionPreference`, `StrictMode`, `Join-Path` separator | `pwsh` on macOS/Linux — covered |
| Registry, `winget`, `%APPDATA%`, Windows-only APIs | Windows native only |

Add a `# TL3 gap` block, naming what was not run and why, only for a check the current environment allows but that is not automated or run.
A check that needs another machine / VM / docker is TL5, not a gap; still write in the test what was not run and why.
The `pwsh-required` risk category in `bin/check-verification-gate.sh` gates commit for changes that include `.ps1` files.

### TL4 aspiration

See [test/claude-e2e.md](test/claude-e2e.md) `## Acceptance Criteria for claude -p Tests` for the current real-`claude -p` test contract. Full-pipeline TL4 (workflow-init → Final Report, driven by a script over stream-json) is not implemented; it is a roadmap item tracked in #1543.