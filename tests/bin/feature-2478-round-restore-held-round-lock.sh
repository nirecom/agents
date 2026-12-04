#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, review-record, round-lock, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478: a held round lock refuses the round untouched.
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

echo "=== C2: the path-kind round holds the round lock ==="
case_begin "held-round-lock-refuses-the-round-untouched" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t7k
F=test-review
round_one "$sid" "$F"
before="$(state "$sid" "$F")"
lock="$(round_file "$sid" "$F").lock"
mkdir "$lock"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — kept now" "C2: unresolved — still rewritten"
LOCK_SLEEP=0.01 fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
undone "held round lock" "$sid" "$F" "$before"
assert_eq "held round lock: no snapshot dir is left" "0" "$(snaps "$sid")"
assert_eq "held round lock: the other holder's lock is not removed" "present" "$([[ -d "$lock" ]] && printf present || printf missing)"
rmdir "$lock"
case_end

finish
