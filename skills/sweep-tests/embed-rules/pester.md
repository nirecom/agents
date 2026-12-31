# Embedding Case Markers — Pester

Rewrite rules for one Pester test file (`*.Tests.ps1`), read by the `/sweep-tests` STE-4 embed subagent.

Goal: the file loads the shared harness and every case is a top-level `Describe` tagged `-Tag 'target:<path>'`, so retire can drop one case when its target is deleted.
`bin/verify-case-embed.sh` re-checks every rule marked (V); a file that fails is reverted and retried.
Marker grammar: `skills/_shared/test-design/case-markers/pester.md`.

## Input and output

- Rewrite the item's input file; write the whole new file to its output path, and touch no other file.
- Embed every file the gate hands you, however hard it is to read.
- Keep the `# Tests:` / `# Tags:` header as given, within the first 10 lines.
- The gate skips a file where a `Describe` sits inside another `Describe` (`nested-describe`).

## Harness

- Load `tests/lib/harness.ps1` once, with the load line of the grammar doc, inside a top-level `BeforeAll` (V).
- Replace every self-implemented harness piece with the harness one (V):
  - `$PASS = 0` / `$FAIL = 0` counters, and functions that redefine a harness name.
- Keep `Should` assertions as they are, and add no trailer.

## Cases

- One case per original top-level `Describe`; never merge two of them.
- When one `Describe` checks several targets, split its `It` blocks into one top-level `Describe` per target, each `It` unchanged.
- Name each `Describe` in a descriptive string constant taken from what its tests check.
- Use one `# Tests:` path as each case's target, and every header path in at least one case (V).
- Give an inseparable block that checks several targets its main target only, and record the choice in the item's notes line.
- Never change what an assertion checks: same command, same expected value, same comparison.

## Helpers and setup

- Move a function, variable or setup step used by only one case into that case's `BeforeAll`.
- Keep every other helper in the top-level `BeforeAll`, above the first case.
- Keep the setup every case needs (temp dir, `AfterAll` cleanup, environment pinning) in the top-level `BeforeAll` / `AfterAll`.
- Leave no function that nothing calls any more (V).

## Do not

- Never put a `target:` tag on a nested `Describe`, a `Context` or an `It`.
- Never build a `Describe` name or a tag from a variable or an expression.
- Never hide a failing assertion (`-Skip`, `try { } catch { }`): the verifier compares the result class and pass/fail counts before and after.
