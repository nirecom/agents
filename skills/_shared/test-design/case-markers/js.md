> Notation file of `skills/_shared/test-design/case-markers.md` (common rules there). Read it when writing or editing a `.js` test.

# Case markers in JavaScript tests

## Helper library

- Put `const { caseBegin, caseEnd } = require("../lib/harness");` at the top of the file, with that exact path.
  - Add the further helpers you use to the same braces.
- Require node:test (`const { test } = require("node:test");`) and write each case as `test(...)`.
  - A file without it is refused with `MISSING_TEST_RUNNER`, new or existing.
- Skip a real-environment test with `{ skip: !tl3Enabled() }`.
- Write a known failure as `xfail("<name>", fn)`.

## Notation

- Open a case with `caseBegin("<name>", "<target>");` and close it with `caseEnd();`, each on one line at column 0.
- Call them by those names, never through a variable or another object.
- Write name and target as one-line string literals with no `${...}` and no escape other than a quote or a backslash.
- Never write a marker call inside a block comment or a multi-line template string.

## Malformed reasons

| Reason | Cause |
|---|---|
| `grammar` | An empty case name |
| `constant` | An argument that is not a one-line string literal |
| `missing-target` | `caseBegin` with a name only |
| `duplicate-target` | `caseBegin` with more than two arguments |
| `target` | A target that breaks the common path rule |
| `depth` | `caseBegin` while a case is still open |
| `balance` | `caseEnd()` without an open case, or a case never closed |
| `nested-target` | An indented `caseBegin` with a name and a target |

## Example

- `caseBegin("missing-header-blocks", "hooks/block-case-markers.js");`
- `test("rejects a file without a Tests header", () => assert.equal(run(FIXTURE), 1));`
- `caseEnd();`
