#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, fallback-brief, scope:issue-specific, TL2, issue-3267, dup-group-keep:time-hard-limit
#
# #2478 T2b: --fallback-brief names the round the loop parses, hands the prior statelessly and
# writes nothing — after a terminal cycle, at round 2, and beside a corrupt counter.
# Split out of feature-2478-fallback-parse.sh for the test-time HARD limit (#3267).
# TL3 gap: a live reviewer agent reading the brief and writing the matching round form by itself.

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

echo "=== T2b: --fallback-brief names the round the loop parses and writes nothing ==="
case_begin "brief-after-terminal-cycle-starts-round-one" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t2b
F=test-review
seed_sid "$sid"
# A prior cycle left its ledger (one open C1) and ended: a recorded step reentry (#3143) starts
# the round over at 1, while the ledger file stays behind.
loop "$sid" "$F" "${CAP[@]}"
assert_eq "setup: the codex round 1 leaves a ledger" "1" "$(ledger_rows "$sid" "$F" | grep -c '^C1|')"
rm -f "$(round_file "$sid" "$F")"
node -e 'require(process.argv[1]).recordStepReentry(process.argv[2], "review_tests", { cause: "reset", triggerId: "t2b", origin: "fixture" });' \
    "$(np "$ROOT/hooks/workflow-state/reentry")" "$sid"
before="$(clf_digest "$(ledger_of "$sid" "$F")")|$(rows "$sid" "$F")|$(inflights "$sid" "$F")"
brief "$sid" "$F" "${CAP[@]}"
assert_eq "brief on a leftover ledger: exit 0" "0" "$L_RC"
assert_eq "brief on a leftover ledger: line 1" "FALLBACK_ROUND=1" "$(printf '%s\n' "$L_OUT" | head -n 1 | tr -d '\r')"
# #3267 S11 / S13: the ledger is carried over a reentry and the brief prints the prior at any round,
# so round 1 of the new cycle already shows the old cycle's open C1.
assert_contains "brief on a carried-over ledger: the old cycle's C1 is in the prior" "- C1 [" "$L_OUT"
assert_eq "brief writes no ROUND_FILE" "missing" "$(clf_file_state "$(round_file "$sid" "$F")")"
assert_eq "brief leaves the ledger, rows and inflights alone" "$before" \
    "$(clf_digest "$(ledger_of "$sid" "$F")")|$(rows "$sid" "$F")|$(inflights "$sid" "$F")"
report "$FX_TMP/$sid-r1.md" NEEDS_REVISION "C1. [MEDIUM] the new cycle's first concern"
fb "$sid" "$F" "$FX_TMP/$sid-r1.md" "${CAP[@]}"
assert_eq "the next ADVANCE parses the round-1 form: exit 1" "1" "$L_RC"
assert_eq "the next ADVANCE is round 1 of reentry 1" "1|1" "$(row "$sid" "$F" -1 reentry)|$(row "$sid" "$F" -1 round)"
# #3267 S11: no archive; the old cycle's C1 keeps its ID and the new MEDIUM is numbered max+1.
assert_eq "the old cycle's C1 is carried over, not archived" "HIGH" \
    "$(ledger_rows "$sid" "$F" | awk -F'|' '$1 == "C1" { print $2 }')"
assert_eq "the new cycle's MEDIUM is C2" "C2" \
    "$(ledger_rows "$sid" "$F" | awk -F'|' '$2 == "MEDIUM" && index($0, "the new cycle") { print $1 }')"
case_end

# Continues the previous case's session: its round-1 ADVANCE left round 2 next.
case_begin "brief-at-round-two-prints-the-prior" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
before="$(clf_digest "$(ledger_of "$sid" "$F")")|$(clf_read "$(round_file "$sid" "$F")")|$(rows "$sid" "$F")"
brief "$sid" "$F" "${CAP[@]}"
assert_eq "brief at round 2: exit 0" "0" "$L_RC"
assert_eq "brief at round 2: line 1" "FALLBACK_ROUND=2" "$(printf '%s\n' "$L_OUT" | head -n 1 | tr -d '\r')"
assert_contains "brief at round 2: the prior header" "Prior open concerns" "$L_OUT"
assert_contains "brief at round 2: the open C2 of this cycle (#3267 S11)" "- C2 [MEDIUM] OPEN" "$L_OUT"
assert_eq "brief at round 2 writes no state" "$before" \
    "$(clf_digest "$(ledger_of "$sid" "$F")")|$(clf_read "$(round_file "$sid" "$F")")|$(rows "$sid" "$F")"
assert_eq "brief at round 2 leaves no inflight" "0" "$(inflights "$sid" "$F")"
case_end

case_begin "brief-on-a-corrupt-counter-reads-the-record-untouched" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
# #3143 S10: the review record, not the counter file, decides the round, so a corrupt
# counter beside an empty record is round 1.
sid=t2bc
F=detail-plan
seed_sid "$sid"
printf 'not-a-round\n' > "$(round_file "$sid" "$F")"
before="$(clf_digest "$(round_file "$sid" "$F")")|$(clf_file_state "$(ledger_of "$sid" "$F")")|$(rows "$sid" "$F")"
brief "$sid" "$F" "${CAP[@]}"
assert_eq "brief on a corrupt counter: exit 0" "0" "$L_RC"
assert_eq "brief on a corrupt counter: the record's round 1" "FALLBACK_ROUND=1" "$(printf '%s\n' "$L_OUT" | head -n 1 | tr -d '\r')"
assert_eq "brief on a corrupt counter: counter, ledger and rows unchanged" "$before" \
    "$(clf_digest "$(round_file "$sid" "$F")")|$(clf_file_state "$(ledger_of "$sid" "$F")")|$(rows "$sid" "$F")"
assert_eq "brief on a corrupt counter: no inflight left" "0" "$(inflights "$sid" "$F")"
assert_eq "brief on a corrupt counter: no round lock left" "missing" "$(clf_file_state "$(round_file "$sid" "$F").lock")"
case_end

finish
