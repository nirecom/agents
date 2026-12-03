#!/usr/bin/env bash
# Tests: skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: feature-3123, feature-2478, review-tests, warnings-accepted, codex-review-loop, cc-fallback, scope:issue-specific, TL2, feature-1993, scan-scope, changed-files, merge-incoming, exit-10
#
# Dispatcher only (Pattern A) — the cases live in tests/hooks/feature-3123-review-tests-rc3/:
# - rc3-marker.sh: #3123 T8 / T10 — the rc 3 marker is accept evidence, not an exit 8 guard.
# - scan-scope-uncommitted.sh: #1993 S4 — the scan-scope list covers uncommitted paths, drops
#   merge-incoming paths, and exits 10 without a review when it is empty.
# Each fragment runs in its own process: the two build separate fixtures (traps, HOME, pinned dirs).
# TL3 gap: a real claude -p session running the test-reviewer agent, and a live codex round that
# reads the injected scan-scope list.

set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-3123-review-tests-rc3"

TOTAL_FAIL=0
for frag in rc3-marker scan-scope-uncommitted; do
    echo "== $frag =="
    bash "$DIR/$frag.sh"
    rc=$?
    if [ "$rc" -ne 0 ]; then
        echo "  (fragment $frag exited $rc)"
        TOTAL_FAIL=$((TOTAL_FAIL + 1))
    fi
done

if [ "$TOTAL_FAIL" -ne 0 ]; then
    echo "RESULT: $TOTAL_FAIL fragment(s) failed"
    exit 1
fi
echo "RESULT: all fragments passed"
exit 0
