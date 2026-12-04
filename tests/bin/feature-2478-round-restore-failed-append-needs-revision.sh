#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478 T6 (S1-4): a NEEDS_REVISION CC-fallback round whose record append fails is undone whole.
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

echo "=== T6: a NEEDS_REVISION round whose append fails is undone ==="
case_begin "needs-revision-round-with-failed-append-is-undone" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t6n
F=detail-plan
round_one "$sid" "$F"
before="$(state "$sid" "$F")"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — kept now" "C2: unresolved — still rewritten"
FX_APPEND_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
undone "append failure at round 2" "$sid" "$F" "$before"
assert_eq "C1 is still open after the undo" "open" \
    "$(ledger_rows "$sid" "$F" | awk -F'|' '$1 == "C1" { print $3 }')"
case_end

finish
