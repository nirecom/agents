#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478 T6 (S1-4): an APPROVED CC-fallback round whose record append fails restores the ledger.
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

echo "=== T6: an APPROVED round whose append fails restores the ledger ==="
case_begin "approved-round-with-failed-append-restores-the-ledger" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t6a
F=test-review
round_one "$sid" "$F"
before="$(state "$sid" "$F")"
report "$FX_TMP/$sid-r2.md" APPROVED
FX_APPEND_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
undone "APPROVED with append failure" "$sid" "$F" "$before"
assert_eq "the converged ledger is back, not deleted" "present" "$(clf_file_state "$(ledger_of "$sid" "$F")")"
case_end

finish
