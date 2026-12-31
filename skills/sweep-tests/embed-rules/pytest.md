# Embedding Case Markers — pytest

Rewrite rules for one pytest test file (`test_*.py`), read by the `/sweep-tests` STE-4 embed subagent.

Goal: the file imports the shared harness and every case is a module-level test decorated with `@pytest.mark.target("<path>")`.
Retire can then drop one case when its target is deleted.
`bin/verify-case-embed.sh` re-checks every rule marked (V); a file that fails is reverted and retried.
Marker grammar: `skills/_shared/test-design/case-markers/pytest.md`.

## Input and output

- Rewrite the item's input file; write the whole new file to its output path, and touch no other file.
- Embed every file the gate hands you, however hard it is to read.
- Keep the `# Tests:` / `# Tags:` header as given, within the first 10 lines.
- The gate skips a file with a test that uses `@pytest.mark.parametrize` (`parametrized-case`).

## Harness

- Import `tests/lib/harness.py` once at module top, with the path line and load line of the grammar doc (V).
- Replace every self-implemented harness piece with the harness one (V):
  - module-level `PASS = 0` / `FAIL = 0` counters, and definitions that redefine a harness name.
- Keep `assert` statements as they are, and add no trailer.

## Cases

- One case per original module-level `test_*` function or `Test*` class; never merge or split tests.
- Keep each original function or class name; rename only a name that does not say what the test checks.
- Use one `# Tests:` path as each case's target, and every header path in at least one case (V).
- Give an inseparable test that checks several targets its main target only, and record the choice in the item's notes line.
- Never change what an assertion checks: same command, same expected value, same comparison.

## Helpers and setup

- Move a helper function or constant used by only one case inside that case.
- Keep every other helper or fixture, and the setup every case needs (`tmp_path` use, environment pinning), at module level before the first case.
- Leave no function that nothing calls any more (V).

## Do not

- Never put the target mark on a method, a nested function, a fixture or a helper.
- Never set the target through a `pytestmark` variable or a mark added at run time.
- Never hide a failing assertion (`pytest.skip`, `xfail`, `try`/`except`): the verifier compares the result class and pass/fail counts before and after.
