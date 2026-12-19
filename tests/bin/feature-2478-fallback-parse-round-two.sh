#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, fallback-brief, scope:issue-specific, TL2, issue-3267, dup-group-keep:time-hard-limit
#
# #2478 T2: round 2+ of a CC-fallback report carries only prior IDs — a new ID is discarded,
# `resolved` closes, the rest is carried into the next round's brief.
# Split out of feature-2478-fallback-parse.sh for the test-time HARD limit (#3267).
# TL3 gap: a live reviewer agent reading the brief and writing the round-2 form by itself.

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

echo "=== T2: round 2 discards a new ID, applies 'resolved', carries the rest into round 3 ==="
case_begin "round-two-discards-new-ids-and-applies-resolved" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t2
F=detail-plan
seed_sid "$sid"
report "$FX_TMP/$sid-r1.md" NEEDS_REVISION "C1. [HIGH] the counter is lost" "C2. [HIGH] the ledger is rewritten"
fb "$sid" "$F" "$FX_TMP/$sid-r1.md" "${CAP[@]}"
assert_eq "round 1: exit 1" "1" "$L_RC"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: resolved — the counter is kept now" \
    "C2: unresolved — the ledger is still rewritten" "C9: unresolved — an invented new concern"
fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
assert_eq "round 2: exit 1" "1" "$L_RC"
assert_contains "round 2: C9 is discarded on stderr" "discarded new concern IDs in round 2: C9" "$L_ERR"
assert_eq "C1 is resolved in the ledger" "resolved" "$(status_of "$sid" "$F" C1)"
assert_eq "C2 stays open in the ledger" "open" "$(status_of "$sid" "$F" C2)"
assert_eq "C9 never enters the ledger" "" "$(status_of "$sid" "$F" C9)"
brief "$sid" "$F" "${CAP[@]}"
assert_eq "brief: exit 0" "0" "$L_RC"
assert_contains "brief: round 3 is next" "FALLBACK_ROUND=3" "$L_OUT"
assert_contains "brief: C2 is carried into round 3's prior" "- C2 [HIGH]" "$L_OUT"
# #3267 S13: the brief hands every state back, so the resolved C1 comes back as FIXED, never as open.
assert_contains "brief: resolved C1 is in the prior as FIXED" "- C1 [HIGH] FIXED" "$L_OUT"
assert_not_contains "brief: resolved C1 is not handed back as open" "- C1 [HIGH] OPEN" "$L_OUT"
assert_not_contains "brief: discarded C9 is not in the prior" "C9" "$L_OUT"
case_end

finish
