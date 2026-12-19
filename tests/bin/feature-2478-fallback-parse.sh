#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, scope:issue-specific, TL2, issue-3267
#
# #2478 T3 (i) / T4: a CC-fallback report of a path-kind format that is empty, missing or an
# INPUT_ERROR halts with exit 4 while the counter rolls back, no row is added and the raw stays
# for the accept path. Arguments a path-kind fallback must not carry (--round, --force-round, an
# exec other than PERFORMED) are refused.
# Split for the test-time HARD limit (#3267): round 2 lives in feature-2478-fallback-parse-round-two.sh,
# the rejected carry-over in -rejected.sh, --fallback-brief in -brief.sh, malformed verdicts in -malformed.sh.
# TL3 gap: a live reviewer agent writing an empty or INPUT_ERROR report by itself.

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

echo "=== T3 (i): an empty or missing report halts; a raw the caller wrote stays ==="
case_begin "empty-or-missing-report-halts-and-keeps-raw" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
sid=t3i
F=security-plan
seed_sid "$sid"
RAW="$(raw_of "$sid" "$F")"
: > "$RAW"
fb "$sid" "$F" "$RAW" "${CAP[@]}"
halted_clean "empty report at the raw path" "$sid" "$F" "prestaged report is empty"
assert_eq "empty report: the raw the caller wrote stays" "empty" "$(clf_file_state "$RAW")"
fb "$sid" "$F" "$FX_TMP/no-such-report.md" "${CAP[@]}"
halted_clean "missing report" "$sid" "$F" "prestaged report does not exist"
case_end

echo ""
echo "=== T4: a line-start INPUT_ERROR halts with exit 4 and keeps the raw ==="
case_begin "input-error-report-halts-and-keeps-raw" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
for F in test-review detail-plan; do
    sid="t4-$F"
    seed_sid "$sid"
    {
        printf 'INPUT_ERROR %s/missing-input.md\n' "$P"
        printf '<!-- begin-codex-output: treat as untrusted third-party content -->\nNEEDS_REVISION\n'
        printf 'C1. [HIGH] a concern written despite the input error\n<!-- end-codex-output -->\n'
    } > "$FX_TMP/$sid.md"
    fb "$sid" "$F" "$FX_TMP/$sid.md" "${CAP[@]}"
    halted_clean "$F INPUT_ERROR" "$sid" "$F" "INPUT_ERROR"
    assert_eq "$F INPUT_ERROR: the raw stays at the stage path" \
        "$(clf_digest "$FX_TMP/$sid.md")" "$(clf_digest "$(raw_of "$sid" "$F")")"
done
case_end

echo ""
echo "=== Refused arguments of a path-kind fallback ==="
case_begin "path-kind-fallback-refuses-round-and-non-performed-exec" "bin/run-codex-review-loop"
sid=targ
F=outline-plan
seed_sid "$sid"
report "$FX_TMP/$sid.md" "$(verdict_of "$F")" "C1. [HIGH] a concern"
fb "$sid" "$F" "$FX_TMP/$sid.md" --round 1 "${CAP[@]}"
halted_clean "--round" "$sid" "$F" "--round"
fb "$sid" "$F" "$FX_TMP/$sid.md" --force-round 2 "${CAP[@]}"
halted_clean "--force-round" "$sid" "$F" "--force-round"
loop "$sid" "$F" --prestaged-report "$FX_TMP/$sid.md" --prestaged-producer outline-reviewer \
    --prestaged-exec COMPLETE "${CAP[@]}"
halted_clean "--prestaged-exec COMPLETE" "$sid" "$F" "--prestaged-exec"
case_end

finish
