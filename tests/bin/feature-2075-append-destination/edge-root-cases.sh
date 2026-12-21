#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-boundary-root.sh (rules/coding/file-split.md).
# Cases G1, G2 (TL2): repo-root detection when --root is omitted.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# run_helper_at <cwd> <args...> — run_helper's sibling for the cases that must
# NOT hand over --root. Same capture contract (OUT / ERR / RC).
run_helper_at() {
    local cwd="$1"; shift
    local outf errf
    outf="$(mktemp)"; errf="$(mktemp)"
    (
        cd "$cwd" || exit 2
        unset GIT_DIR GIT_WORK_TREE
        run_with_timeout 120 bash "$HELPER" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# ── G1 source mode resolves the repo root from the CWD ─────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper_at "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran G1
check_eq "G1 exit code with --root omitted" "0" "$RC"
assert_row "G1" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── G2 test-file mode, from a SUBDIRECTORY (git root, not the CWD) ─────────
add_test_file "$R" "bin/self.sh" "src/x.sh" "scope:common" 30
run_helper_at "$R/tests" --test-file "tests/bin/self.sh"
ROW="$(row_n "$OUT" 1)"
case_ran G2
check_eq "G2 exit code from a subdirectory" "0" "$RC"
assert_row "G2" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "G2 the path is still reported relative to the git root" "tests/bin/a.sh" \
    "$(dcol "$ROW" 4)"

grp_done "edge-root-cases.sh"
