#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-usage.sh (rules/coding/file-split.md).
# Cases H15, H16 (TL2): usage errors and the fail-closed environment error.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H15 usage errors: exit 2 and not a single row on stdout ────────────────
R="$(make_repo)"
case_ran H15
run_helper --root "$R"
check_eq "H15 no mode exits 2" "2" "$RC"
check_eq "H15 no mode prints no row" "" "$OUT"
run_helper --root "$R" --sources "src/x.sh" --test-file "tests/bin/a.sh"
check_eq "H15 both modes exit 2" "2" "$RC"
check_eq "H15 both modes print no row" "" "$OUT"
run_helper --root "$R" --bogus
check_eq "H15 unknown flag exits 2" "2" "$RC"
run_helper --root "$R" --sources ""
check_eq "H15 empty query exits 2" "2" "$RC"
run_helper --root "$R" --sources "/abs/x.sh"
check_eq "H15 absolute source token exits 2" "2" "$RC"
run_helper --root "$R" --sources "src/x.sh" --hard-max "abc"
check_eq "H15 non-numeric --hard-max exits 2" "2" "$RC"

# ── H16 environment error is fail-closed, never a CWD fallback ─────────────
case_ran H16
run_helper --root "$NEUTRAL_DIR" --sources "src/x.sh"
check_eq "H16 non-repo --root exits 3" "3" "$RC"
check_eq "H16 non-repo --root prints no row" "" "$OUT"

grp_done "helper-usage-cases.sh"
