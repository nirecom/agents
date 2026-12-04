#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478 T6 (S1-4): row, counter and ledger move together when the append lands but the
# inflight close fails.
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

echo "=== T6: an append that lands but whose inflight close fails keeps row, counter and ledger in step ==="
case_begin "row-counter-ledger-stay-in-step-on-close-failure" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t6c
F=detail-plan
round_one "$sid" "$F"
led0="$(clf_digest "$(ledger_of "$sid" "$F")")"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — kept now" "C2: unresolved — still rewritten"
FX_CLOSE_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
assert_not_contains "close failure: not refused as a format without prestaged support" "not permitted" "$L_ERR"
yn() { if [ "$1" = "$2" ]; then printf n; else printf y; fi; }
triple="$(yn "$(rows "$sid" "$F")" 1)$(yn "$(clf_read "$(round_file "$sid" "$F")")" 1)$(yn "$(clf_digest "$(ledger_of "$sid" "$F")")" "$led0")"
case "$triple" in
    yyy|nnn) pass "close failure: row / counter / ledger moved together ($triple)" ;;
    *) fail "close failure: row / counter / ledger out of step (row,counter,ledger changed = $triple)" ;;
esac
assert_eq "close failure: the row is not parked for a second replay" "missing" \
    "$(clf_file_state "$(side "$sid" "$F" -unrecorded.jsonl)")"
find "$(ctl "$sid")" -maxdepth 1 -name "$F-review-rounds-inflight-*" -exec rm -rf {} +
case_end

finish
