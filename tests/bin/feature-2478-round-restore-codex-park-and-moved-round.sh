#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh, bin/lib/codex-review-loop/verdict-sentinel.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2
#
# #2478: a codex round whose record fails still parks the row (unchanged); a round-number
# file rewritten by another writer loses to the record (#3143).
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

echo "=== Unchanged: a codex round whose record fails still parks the row ==="
case_begin "codex-round-record-failure-still-parks" "bin/lib/codex-review-loop/verdict-sentinel.sh"
sid=t6p
F=detail-plan
seed_sid "$sid"
FX_APPEND_FAIL=1 loop "$sid" "$F" "${CAP[@]}"
assert_ne "codex round with a failed record: not a clean exit" "0" "$L_RC"
assert_eq "codex round: the row is parked" "present" "$(clf_file_state "$(side "$sid" "$F" -unrecorded.jsonl)")"
assert_eq "codex round: the counter is committed" "1" "$(clf_read "$(round_file "$sid" "$F")")"
rr preflight --session "$sid" --format "$F"
assert_eq "codex round: the next preflight replays the parked row" "1" "$(rows "$sid" "$F")"
case_end

echo ""
echo "=== C3: a round-number file rewritten by another writer loses to the record (#3143) ==="
case_begin "moved-round-file-loses-to-the-record" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t7m
F=outline-plan
round_one "$sid" "$F"
rf="$(round_file "$sid" "$F")"
report "$FX_TMP/$sid-r2.md" "$(verdict_of "$F")" "C1: resolved — kept now" "C2: unresolved — still rewritten"
FX_MOVE_ROUND_NAME="${rf#"$(ctl "$sid")/"}" FX_MOVE_ROUND_TO=3 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
assert_eq "round file moved to 3: the round still runs (record-derived), exit 1" "1" "$L_RC"
assert_eq "round file moved: the new row is round 2, from the record, not 3 or 4" "2|2" \
    "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)"
assert_eq "round file moved: the row is not parked" "missing" "$(clf_file_state "$(side "$sid" "$F" -unrecorded.jsonl)")"
assert_eq "round file moved: no inflight left" "0" "$(inflights "$sid" "$F")"
assert_eq "round file moved: no snapshot dir is left" "0" "$(snaps "$sid")"
assert_eq "round file moved: no round lock is left" "missing" "$(clf_file_state "$rf.lock")"
case_end

finish
