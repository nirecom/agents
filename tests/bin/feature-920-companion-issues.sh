#!/bin/bash
# tests/bin/feature-920-companion-issues.sh
# Tests: bin/github-issues/find-companion-issues.sh, bin/github-issues/lib/companion-passes.sh, bin/workflow/workflow-init-driver, bin/workflow/lib/workflow-init/phases/wip-check.js, skills/clarify-intent/scripts/companion-search.sh, .env.example
# Tags: companion-issues, workflow-init, clarify-intent, find-companion-issues, scope:issue-specific
#
# Dispatch + aggregate entrypoint; logic lives in the sibling folder
# (rules/coding/file-split.md Pattern A). Each split group also runs standalone.
# L3 gap: live invocation of find-companion-issues.sh and AskUserQuestion firing;
# mitigated at WORKFLOW_USER_VERIFIED preflight (skill-orchestration).

set -uo pipefail

SPLIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-920-companion-issues"

SPLIT_GROUPS=(
    "a-series.sh"
    "a-wip-series.sh"
    "b-series.sh"
    "b-search-series.sh"
    "c-d-series.sh"
    "fc-series.sh"
    "g-series.sh"
)

TOTAL_PASS=0
TOTAL_FAIL=0

for group in "${SPLIT_GROUPS[@]}"; do
    script="$SPLIT_DIR/$group"
    if [ ! -f "$script" ]; then
        echo "FAIL: split group missing: $script"
        TOTAL_FAIL=$((TOTAL_FAIL + 1))
        continue
    fi

    echo ""
    echo "═══ $group ═══"
    out_file="$(mktemp)"
    bash "$script" 2>&1 | tee "$out_file"
    rc=${PIPESTATUS[0]}

    results_line="$(grep -E '^Results: [0-9]+ passed, [0-9]+ failed' "$out_file" | tail -1)"
    if [ -n "$results_line" ]; then
        g_pass="$(printf '%s' "$results_line" | sed -E 's/^Results: ([0-9]+) passed.*/\1/')"
        g_fail="$(printf '%s' "$results_line" | sed -E 's/.* ([0-9]+) failed.*/\1/')"
        TOTAL_PASS=$((TOTAL_PASS + g_pass))
        TOTAL_FAIL=$((TOTAL_FAIL + g_fail))
    else
        echo "WARN: $group emitted no Results line (exit=$rc); counting as 1 failure"
        TOTAL_FAIL=$((TOTAL_FAIL + 1))
    fi
    rm -f "$out_file"
done

echo ""
echo "═════════════════════════════════════════"
echo "Aggregate Results: $TOTAL_PASS passed, $TOTAL_FAIL failed"
[ "$TOTAL_FAIL" -eq 0 ] && exit 0 || exit 1
