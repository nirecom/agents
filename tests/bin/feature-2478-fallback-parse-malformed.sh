#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, scope:issue-specific, TL2, issue-3267, dup-group-keep:time-hard-limit
#
# #2478 T3 (ii): a CC-fallback report with an empty verdict block or a keyword that is not the
# format's halts with exit 4, per format; the counter rolls back, no row is added and the raw stays.
# Split out of feature-2478-fallback-parse.sh for the test-time HARD limit (#3267).
# TL3 gap: a live reviewer agent writing a malformed verdict by itself.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# Re-state the fixture's pins at this file's top level (the isolation checker reads each file on its own).
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"
# shellcheck source=tests/bin/feature-2478-fallback/parse-helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/parse-helpers.sh"

# malformed_per_format <fmt> <bad-keyword> — an empty verdict block and a wrong keyword.
malformed_per_format() {
    local F="$1" bad="$2" sid
    sid="t3e-$F"
    seed_sid "$sid"
    report "$FX_TMP/$sid.md" "" "   "
    fb "$sid" "$F" "$FX_TMP/$sid.md" "${CAP[@]}"
    halted_clean "$F empty verdict" "$sid" "$F" "empty verdict block"
    assert_eq "$F empty verdict: the raw stays at the stage path" \
        "$(clf_digest "$FX_TMP/$sid.md")" "$(clf_digest "$(raw_of "$sid" "$F")")"
    sid="t3k-$F"
    seed_sid "$sid"
    report "$FX_TMP/$sid.md" "$bad" "C1. [HIGH] a concern under a wrong keyword"
    fb "$sid" "$F" "$FX_TMP/$sid.md" "${CAP[@]}"
    halted_clean "$F keyword '$bad'" "$sid" "$F" "verdict malformed"
    assert_eq "$F keyword '$bad': the raw stays at the stage path" \
        "$(clf_digest "$FX_TMP/$sid.md")" "$(clf_digest "$(raw_of "$sid" "$F")")"
}

echo "=== T3 (ii): an empty verdict or a wrong keyword halts per format ==="
case_begin "test-review-malformed-verdict-halts" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
malformed_per_format test-review LGTM
case_end
case_begin "security-plan-malformed-verdict-halts" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
malformed_per_format security-plan "MISSING_ALTERNATIVE: not this format's keyword"
case_end
case_begin "outline-plan-malformed-verdict-halts" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
malformed_per_format outline-plan REJECTED
case_end
case_begin "detail-plan-malformed-verdict-halts" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
malformed_per_format detail-plan REJECTED
case_end

finish
