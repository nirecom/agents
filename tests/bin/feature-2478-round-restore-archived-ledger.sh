#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478 T6 (S1-4): a failed round 1 brings the archived old-cycle ledger back.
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

echo "=== T6: a failed round 1 brings the archived old-cycle ledger back ==="
case_begin "round-one-failure-restores-the-archived-ledger" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t6r
F=outline-plan
seed_sid "$sid"
loop "$sid" "$F" "${CAP[@]}"
rm -f "$(round_file "$sid" "$F")"
old="$(clf_digest "$(ledger_of "$sid" "$F")")"
assert_ne "setup: an old-cycle ledger exists" "absent" "$old"
before="$(state "$sid" "$F")"
report "$FX_TMP/$sid-r1.md" "$(verdict_of "$F")" "C1. [HIGH] the new cycle's concern"
FX_REDUCE_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r1.md" "${CAP[@]}"
undone "round 1 failure" "$sid" "$F" "$before"
assert_eq "the old-cycle ledger is back with its content" "$old" "$(clf_digest "$(ledger_of "$sid" "$F")")"
assert_eq "no .prev-* archive is left" "0" "$(find "$(ctl "$sid")" -maxdepth 1 -name '.prev-*' | grep -c .)"
assert_eq "no ROUND_FILE" "missing" "$(clf_file_state "$(round_file "$sid" "$F")")"
case_end

finish
