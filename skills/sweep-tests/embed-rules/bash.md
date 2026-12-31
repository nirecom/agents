# Embedding Case Markers — bash

Rewrite rules for one bash test file, read by the `/sweep-tests` STE-4 embed subagent.

Goal: the file sources the shared harness and every test sits in a `case_begin`/`case_end` block, so retire can drop one case when its target is deleted.
`bin/verify-case-embed.sh` re-checks every rule marked (V); a file that fails is reverted and retried.
Marker grammar: `skills/_shared/test-design/case-markers.md`.

## Input and output

- Rewrite the item's input file; write the whole new file to its output path, and touch no other file.
- Embed every file the gate hands you, however hard it is to read.
- Keep the shebang and the `# Tests:` / `# Tags:` header as given, within the first 10 lines.

## Harness

- Source `tests/lib/harness.sh` once near the top, with the path form the file already uses for `SCRIPT_CHECKOUT_ROOT` (V).
- Replace every self-implemented harness piece with the harness one (V):
  - `pass`/`fail`/`skip`/`assert_eq` definitions, `PASS=0`/`FAIL=0` counters, local `case_begin`/`case_end`.
- Keep the trailer `echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"` and the final `exit` on the fail count.
- The gate skips a file that sources another `tests/lib/*harness*.sh` (`narrow-harness`).

## Cases

- One case per original test function or test block; never merge or split tests.
- Name each case in descriptive kebab-case taken from what the test checks.
- Use one `# Tests:` path as each case's target, and every header path in at least one case (V).
- Give an inseparable block that checks several targets its main target only, and record the choice in the item's notes line.
- Never change what an assertion checks: same command, same expected value, same comparison.

## Helpers and setup

- Move a function, variable or setup step used by only one case inside that case.
- Keep every other helper, and the setup every case needs (temp dir, `trap`, environment pinning), at top level before the first case.
- Leave no function that nothing calls any more (V).

## Do not

- Never put a marker inside a function, loop, `if`, `{ }` group or heredoc.
- Never write the marker words in a comment or string.
- Never hide a failing assertion (`|| true`, `set +e`): the verifier compares the result class and pass/fail counts before and after.
