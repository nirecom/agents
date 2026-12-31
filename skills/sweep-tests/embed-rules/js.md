# Embedding Case Markers — JavaScript

Rewrite rules for one JavaScript test file (`*.js`), read by the `/sweep-tests` STE-4 embed subagent.

Goal: the file requires the shared harness and every test sits between a column-0 `caseBegin("<name>", "<target>");` and `caseEnd();`.
Retire can then drop one case when its target is deleted.
`bin/verify-case-embed.sh` re-checks every rule marked (V); a file that fails is reverted and retried.
Marker grammar: `skills/_shared/test-design/case-markers/js.md`.

## Input and output

- Rewrite the item's input file; write the whole new file to its output path, and touch no other file.
- Embed every file the gate hands you, however hard it is to read.
- Keep the shebang and the `// Tests:` / `// Tags:` header as given, within the first 10 lines.
- The gate skips a file that does not use `node:test`, i.e. its own runner or a plain script (`custom-runner`).

## Harness

- Require `tests/lib/harness.js` once at the top, with the load line of the grammar doc, listing `caseBegin` and `caseEnd` (V).
- Replace every self-implemented harness piece with the harness one (V):
  - top-level `PASS = 0` / `FAIL = 0` counters, and functions that redefine a harness name.
- Keep `assert` calls as they are, and add no trailer.

## Cases

- One case per original top-level `test(...)` or `describe(...)` call; never merge or split tests.
- Name each case in descriptive kebab-case taken from what the test checks.
- Use one `// Tests:` path as each case's target, and every header path in at least one case (V).
- Give an inseparable block that checks several targets its main target only, and record the choice in the item's notes line.
- Never change what an assertion checks: same call, same expected value, same comparison.

## Helpers and setup

- Move a function, constant or setup step used by only one case inside that case's range.
- Keep every other helper, and the setup every case needs, at top level before the first case.
  - That setup is `require` lines, temp dir, `before`/`after` hooks and environment pinning.
- Leave no function that nothing calls any more (V).

## Do not

- Never indent a marker or put one inside a function, a `describe` body, a block comment or a template string.
- Never call the markers through a variable or another object.
- Never hide a failing assertion (`{ skip: true }`, `todo`, `try`/`catch`): the verifier compares the result class and pass/fail counts before and after.
