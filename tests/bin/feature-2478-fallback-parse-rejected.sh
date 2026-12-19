#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, fallback-brief, scope:issue-specific, TL2, issue-3267, dup-group-keep:time-hard-limit
#
# #2478 T2c: a concern rejected between CC-fallback rounds stays rejected in the next round, and
# the brief hands it back as REJECTED, never as open.
# Split out of feature-2478-fallback-parse.sh for the test-time HARD limit (#3267).
# TL3 gap: a live reviewer agent re-raising a rejected concern by itself.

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

echo "=== T2c: a concern rejected between fallback rounds stays rejected in the next round ==="
case_begin "rejected-concern-carried-over-into-next-fallback-round" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t2c
F=detail-plan
seed_sid "$sid"
# #3229 S3: a HIGH reject needs the user's grant. Granted before round 1: the grant seeds the
# workflow state, and a state born after round 1 would drop that round from the reentry window.
c1_d="$(set +u; . "$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger.sh" >/dev/null 2>&1; cl_discrim "the user rejects this concern")"
node "$SCRIPT_CHECKOUT_ROOT/tests/lib/high-reject-grant.js" "$sid" "$F" "$c1_d" >/dev/null 2>&1 || fail "grant fixture failed: $sid $F $c1_d"
report "$FX_TMP/$sid-r1.md" NEEDS_REVISION "C1. [HIGH] the user rejects this concern" "C2. [HIGH] the ledger is rewritten"
fb "$sid" "$F" "$FX_TMP/$sid-r1.md" "${CAP[@]}"
assert_eq "round 1: exit 1" "1" "$L_RC"
assert_eq "the granted DISCRIM is C1's" "$c1_d" "$(ledger_rows "$sid" "$F" | awk -F'|' '$1 == "C1" { print $7 }')"
rj_rc=0
"$ROOT/bin/concern-ledger" reject --ledger "$(ledger_of "$sid" "$F")" --plans-dir "$P" --session-id "$sid" \
    --format "$F" --id C1 --reason "rejected by the user" >/dev/null 2>&1 || rj_rc=$?
assert_eq "concern-ledger reject C1: exit 0" "0" "$rj_rc"
assert_eq "C1 is rejected after the reject" "rejected" "$(status_of "$sid" "$F" C1)"
brief "$sid" "$F" "${CAP[@]}"
assert_eq "brief: round 2 is next" "FALLBACK_ROUND=2" "$(printf '%s\n' "$L_OUT" | head -n 1 | tr -d '\r')"
assert_contains "brief: rejected C1 is in the prior as REJECTED (#3267 S13)" "- C1 [HIGH] REJECTED" "$L_OUT"
assert_not_contains "brief: rejected C1 is not handed back as open" "- C1 [HIGH] OPEN" "$L_OUT"
assert_contains "brief: open C2 is in the prior" "- C2 [HIGH]" "$L_OUT"
report "$FX_TMP/$sid-r2.md" NEEDS_REVISION "C1: unresolved — the reviewer re-raises the rejected concern" \
    "C2: unresolved — the ledger is still rewritten"
fb "$sid" "$F" "$FX_TMP/$sid-r2.md" "${CAP[@]}"
assert_eq "round 2: exit 1" "1" "$L_RC"
assert_eq "C1 stays rejected after round 2" "rejected" "$(status_of "$sid" "$F" C1)"
assert_not_contains "C1 carries no reopen flag" "reopen" \
    "$(ledger_rows "$sid" "$F" | awk -F'|' '$1 == "C1" { print $10 }')"
assert_eq "C2 stays open after round 2" "open" "$(status_of "$sid" "$F" C2)"
brief "$sid" "$F" "${CAP[@]}"
assert_contains "brief: round 3 is next" "FALLBACK_ROUND=3" "$L_OUT"
assert_contains "brief: rejected C1 stays REJECTED in round 3's prior" "- C1 [HIGH] REJECTED" "$L_OUT"
assert_not_contains "brief: rejected C1 is not open in round 3's prior" "- C1 [HIGH] OPEN" "$L_OUT"
assert_contains "brief: C2 is carried into round 3's prior" "- C2 [HIGH]" "$L_OUT"
case_end

finish
