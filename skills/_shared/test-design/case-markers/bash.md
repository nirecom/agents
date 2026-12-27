> Notation file of `skills/_shared/test-design/case-markers.md` (common rules there). Read it when writing or editing a `.sh` test.

# Case markers in bash tests

## Helper library

- `source` the helper through the checkout-root variable the test file assigns from its own path (`docs/architecture/claude-code/root-names.md`).
- End the path in the literal `tests/lib/harness.sh`.
- Load it before the first marker and before the first line that runs a hook or bin entrypoint.
- Never define `case_begin()`/`case_end()` yourself, and never guard with `declare -f case_begin`.

## Notation

- Open a case with `case_begin "<name>" "<target>"` and close it with `case_end`.
  - Name it in kebab-case.
- Put both at column 0 and depth 0 — never inside `if`/`while`/`for`/`case`, a function, or a `{ }` group.
- Alternate `case_begin` and `case_end` strictly, in equal counts.
- Never write either word in a comment or an inline string.
  - Put marker text a fixture needs into a heredoc body.
- Turn a multi-line inline script before a marker (`node -e '...'`, multi-line `"..."`) into a heredoc.

## Malformed reasons

| Reason | Cause |
|---|---|
| `grammar` | An unreadable marker line, a marker word in a comment or string, or a local `case_begin`/`case_end` definition |
| `depth` | A marker inside a block, a function, or a group |
| `target` | A target that breaks the common path rule |
| `balance` | Unpaired or doubled markers |

- `UNCERTAIN_CASE_MARKER` (WARN) replaces `depth` after a multi-line quoted string.
  - Retire then treats the file as a whole.

## Example

Three lines, each at column 0:

- `case_begin "missing-header-blocks" "bin/check-test-frontmatter.sh"`
- `assert_eq "$(run_checker "$fixture")" "1"`
- `case_end`
