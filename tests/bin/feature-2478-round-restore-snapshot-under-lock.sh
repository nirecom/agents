#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478: the path-kind round takes its snapshot under the round lock, so an undo keeps
# another holder's write.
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

case_begin "path-round-snapshot-is-taken-under-the-round-lock" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t7i
F=detail-plan
round_one "$sid" "$F"
uc="$(artifact_of "$sid" "$F")"
lock="$(round_file "$sid" "$F").lock"
mkdir "$lock"
# The other holder writes once this run waits (its snapshot is taken, or 3 s pass), then lets go.
(
    for _ in $(seq 1 200); do [[ "$(inflights "$sid" "$F")" != 0 ]] && break; sleep 0.05; done
    for _ in $(seq 1 30); do [[ "$(snaps "$sid")" != 0 ]] && break; sleep 0.1; done
    printf '\n' >> "$uc"
    cp -p "$uc" "$FX_TMP/$sid-uc-by-holder"
    rmdir "$lock"
) &
holder=$!
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — kept now" "C2: unresolved — still rewritten"
LOCK_SLEEP=0.1 FX_APPEND_FAIL=1 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
wait "$holder"
assert_eq "interleaved holder: the failed round exits 4" "4" "$L_RC"
assert_eq "interleaved holder: the undo keeps the holder's write" \
    "$(clf_digest "$FX_TMP/$sid-uc-by-holder")" "$(clf_digest "$uc")"
assert_eq "interleaved holder: no snapshot dir is left" "0" "$(snaps "$sid")"
case_end

finish
