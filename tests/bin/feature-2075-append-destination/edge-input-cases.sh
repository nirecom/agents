#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-input.sh (rules/coding/file-split.md).
# Cases V1, V2, E1-E4 (TL2): CLI-surface robustness — V injection, E malformed input.
# E5, E6 and I1 live in edge-input-limit-cases.sh; E7 in edge-batch-cases.sh, E8 in edge-batch-sources-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

case_begin "edge-input-series" "bin/find-tests-for-source.sh"

# ── V1 embedded traversal is rejected, not normalized away ─────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
case_ran V1
for _v1 in "src/../x.sh" "./../x.sh" "src/../../etc/passwd"; do
    run_helper --root "$R" --sources "$_v1"
    check_eq "V1 [$_v1] exits 2" "2" "$RC"
    check_eq "V1 [$_v1] prints no row" "" "$OUT"
done

# ── V2 shell metacharacters never reach a shell ────────────────────────────
# The payloads try to create INJECTED inside the fixture repo. A token that
# survives to an unquoted expansion anywhere in the helper would leave the file
# behind even if the row itself looked harmless, so the marker is the assertion.
case_ran V2
V2_MARKER="$R/INJECTED"
for _v2 in 'src/x.sh; touch INJECTED' 'src/x.sh$(touch INJECTED)' 'src/x.sh`touch INJECTED`' '$(touch INJECTED)'; do
    run_helper --root "$R" --sources "$_v2"
    check_eq "V2 [$_v2] exits 2" "2" "$RC"
    check_eq "V2 [$_v2] prints no row" "" "$OUT"
done
if [[ -e "$V2_MARKER" ]]; then
    fail "V2 an injection payload created $V2_MARKER — a query token reached a shell"
else
    pass "V2 no injection payload created a marker file"
fi

# ── E1 repeated --test-file: one row each, in order, each self-excluding ───
R="$(make_repo)"
add_test_file "$R" "bin/self.sh" "src/x.sh" "scope:common" 20
add_test_file "$R" "bin/other.sh" "src/x.sh" "scope:common" 30
run_helper --root "$R" --test-file "tests/bin/self.sh" --test-file "tests/bin/other.sh"
case_ran E1
check_eq "E1 one row per --test-file" "2" "$(nrows "$OUT")"
assert_row "E1 row1" "$(row_n "$OUT" 1)" "append" "exact" "tests/bin/other.sh" "tests/bin/other.sh"
assert_row "E1 row2" "$(row_n "$OUT" 2)" "append" "exact" "tests/bin/self.sh" "tests/bin/self.sh"

# ── E2 a --test-file that does not exist ───────────────────────────────────
# The plan fixes no verdict name for this input, so the assertion is the
# contract that holds either way: no crash, and never an append target for a
# file whose `# Tests:` set could not be read.
case_ran E2
run_helper --root "$R" --test-file "tests/bin/nope.sh"
if [[ "$RC" == "0" || "$RC" == "2" ]]; then
    pass "E2 a nonexistent --test-file is a handled input (rc $RC)"
else
    fail "E2 a nonexistent --test-file produced rc $RC — neither a row nor a usage error"
fi
assert_no_append() {
    local label="$1" out="$2"
    if [[ -z "$out" ]]; then pass "$label (no row emitted)"; return 0; fi
    if [[ "$(col "$(row_n "$out" 1)" 2)" == "append" ]]; then
        fail "$label — an unreadable query yielded an append target"
    else
        pass "$label"
    fi
}
assert_no_append "E2 an unreadable query never yields append" "$OUT"

# ── E3 a --test-file that exists but cannot be read ────────────────────────
# cycle2-C6 gap: on Windows/NTFS and some Docker volumes chmod 000 is silently
# ignored; E3 auto-skips there and the unreadable-input path is a known gap.
case_ran E3
E3F="$R/tests/bin/locked.sh"
add_test_file "$R" "bin/locked.sh" "src/x.sh" "scope:common" 20
chmod 000 "$E3F" 2>/dev/null || true
if [[ -r "$E3F" ]]; then
    skip "E3 this filesystem ignores chmod 000 — unreadable-input path not exercised"
else
    run_helper --root "$R" --test-file "tests/bin/locked.sh"
    if [[ "$RC" == "0" || "$RC" == "2" ]]; then
        pass "E3 an unreadable --test-file is a handled input (rc $RC)"
    else
        fail "E3 an unreadable --test-file produced rc $RC"
    fi
    assert_no_append "E3 an unreadable query never yields append" "$OUT"
fi
chmod u+rw "$E3F" 2>/dev/null || true

# ── E4 empty CSV elements in --sources ─────────────────────────────────────
case_ran E4
for _e4 in "src/x.sh,,src/y.sh" ",src/x.sh" "src/x.sh," "," "   "; do
    run_helper --root "$R" --sources "$_e4"
    check_eq "E4 [$_e4] exits 2" "2" "$RC"
    check_eq "E4 [$_e4] prints no row" "" "$OUT"
done

case_end

grp_done "edge-input-cases.sh"
