> Detail file of `skills/_shared/test-design.md`. Read it when the target is a parser, a regex constant, or an allowlist file.

## Table-Driven Tests

Use table-driven tests when any of these holds:

- The change touches a parser, regex constant, or allowlist (e.g. `sentinel-patterns.js`).
- The same function is tested with 2 or more inputs.
- An existing test file for such a target has fewer than 2 cases per logical path.

### Bash

- Write rows `name | input | want` in a quoted heredoc and read them with `while IFS='|' read -r name input want`.
- Skip blank and `#` rows, and strip whitespace from `name` and `want`.
- Assert each row with `assert_eq "$name" "$want" "$got"`.
- Define `assert_eq` in each test file, not in a shared library: print PASS or FAIL with the name, print both values with `printf '%q'` on FAIL, and count both.

### JS

- Iterate with `cases.forEach()` or `for (const {name, input, want} of cases)`, and put `name` in every assertion message.

## Mutation Probe

Also run `bash "$AGENTS_MAIN_ROOT/bin/mutation-probe.sh" <target-js-file>` in these cases:

- Adding a regex constant: the test must FAIL when the constant is removed.
- Fixing a regex bug: the regression test must FAIL against the unpatched code.

At least 80% of the probed regex constants must cause a test FAIL.
A `--test-cmd` test must read the mutated copy through `MUTATION_PROBE_ROOT` or `MUTATION_PROBE_TARGET` (`--help`).
The probe sees only single-line `const NAME = /regex/;`, not two-line constants or patterns inside object literals.
