#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478: an append that lands although the CLI ends non-zero keeps the round.
# TL3 gap: a disk-full or permission failure of the real host filesystem mid-round.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"
# shellcheck source=tests/bin/feature-2478-fallback/round-restore-helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/round-restore-helpers.sh"

echo "=== C1: an append that lands although the CLI ends non-zero keeps the round ==="
case_begin "landed-append-with-failed-cli-is-not-undone" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t7l
F=detail-plan
round_one "$sid" "$F"
led0="$(clf_digest "$(ledger_of "$sid" "$F")")"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — kept now" "C2: unresolved — still rewritten"
FX_APPEND_LAND_THEN_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
assert_eq "landed append: the record holds round 1 and round 2" "2" "$(rows "$sid" "$F")"
assert_eq "landed append: the last row is round 2" "2" "$(row "$sid" "$F" -1 round)"
assert_eq "landed append: the counter holds round 2 (NEEDS_REVISION continues)" "2" "$(clf_read "$(round_file "$sid" "$F")")"
assert_ne "landed append: the ledger keeps this round's fold" "$led0" "$(clf_digest "$(ledger_of "$sid" "$F")")"
assert_eq "landed append: C1 is resolved by this round" "resolved" \
    "$(ledger_rows "$sid" "$F" | awk -F'|' '$1 == "C1" { print $3 }')"
assert_eq "landed append: no snapshot dir is left" "0" "$(snaps "$sid")"
assert_contains "landed append: stderr says the row landed" "landed" "$L_ERR"
assert_eq "landed append: the row is not parked" "missing" "$(clf_file_state "$(side "$sid" "$F" -unrecorded.jsonl)")"
case_end

finish
