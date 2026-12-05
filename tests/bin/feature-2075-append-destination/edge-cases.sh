#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-boundary.sh (rules/coding/file-split.md).
# Cases B1-B3, B6, B7 (TL2): boundary values against the same target/harness as
# helper-cases.sh's H family. Broken-corpus cases (B4, B5) live in
# edge-broken-cases.sh, repo-root detection (G1, G2) in edge-root-cases.sh.

# shellcheck source=../../lib/harness.sh
if ! declare -f pass >/dev/null 2>&1; then
  AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
  source "$AGENTS_ROOT/tests/lib/harness.sh"
fi

case_begin "edge-series" "bin/find-tests-for-source.sh"

# ── B1 one line under the limit still appends ──────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/edge.sh" "src/x.sh" "scope:common" 499
run_helper --root "$R" --hard-max 500 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran B1
check_eq "B1 exit code" "0" "$RC"
assert_row "B1" "$ROW" "append" "exact" "tests/bin/edge.sh" "tests/bin/edge.sh"
check_eq "B1 target_lines is the 499-line count" "499" "$(col "$ROW" 5)"
check_eq "B1 nothing was excluded at 499" "-" "$(list_files "$(col "$ROW" 8)")"

# ── B2 exactly at the limit still appends (the `<=` vs `<` discriminator) ──
# rules/coding/file-split.md: HARD is `>500` lines, so a candidate at exactly
# 500 is still compliant and must remain viable — only a candidate that
# EXCEEDS the limit (see H12 at 501) is excluded.
R="$(make_repo)"
add_test_file "$R" "bin/edge.sh" "src/x.sh" "scope:common" 500
run_helper --root "$R" --hard-max 500 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran B2
check_eq "B2 exit code" "0" "$RC"
assert_row "B2" "$ROW" "append" "exact" "tests/bin/edge.sh" "tests/bin/edge.sh"
check_eq "B2 target_lines is exactly 500" "500" "$(col "$ROW" 5)"
check_eq "B2 nothing was excluded at exactly 500" "-" "$(list_files "$(col "$ROW" 8)")"

# ── B3 the same pair against the BUILT-IN default, with no --hard-max ──────
# H12 pins 501 (over); this pins 499 (under). Only both together prove 500.
R="$(make_repo)"
add_test_file "$R" "bin/edge.sh" "src/x.sh" "scope:common" 499
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran B3
assert_row "B3" "$ROW" "append" "exact" "tests/bin/edge.sh" "tests/bin/edge.sh"
check_eq "B3 the helper never invents a split verdict for a near-limit target" \
    "append" "$(col "$ROW" 2)"

# ── B6 --hard-max INT_MAX: a valid candidate is still reachable ────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --hard-max 2147483647 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran B6
check_eq "B6 exit code" "0" "$RC"
assert_row "B6" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── B7 very long source token does not crash the helper ────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
_b7_src="src/"
for _b7i in {1..241}; do _b7_src="${_b7_src}x"; done
_b7_src="${_b7_src}.sh"
run_helper --root "$R" --sources "$_b7_src"
case_ran B7
if [[ "$RC" -eq 0 || "$RC" -eq 2 ]]; then
    pass "B7 very long source token exits $RC without crashing"
else
    fail "B7 very long source token exited $RC — expected 0 or 2"
fi

case_end

grp_done "edge-cases.sh"
