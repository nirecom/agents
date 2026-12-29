#!/usr/bin/env bash
# Tests: bin/lib/review-groups/run.sh, bin/run-codex-review-loop
# Tags: TL2, scope:common, review-groups, codex-reviewer, codex-review-loop, security-code, exit-3, cc-fallback, pwsh-not-required
#
# What the review loop does with a grouped review (#3337): a failed group or an inconsistent group plan is exit 3
# and the prestaged report settles the round; a complete one ends it. Only the codex CLI is the shared fake.
# TL3 gap (what this test does NOT catch):
# - the review-code-security skill acting on exit 3 (a real session starting the scanner agent)
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-review-groups-codex.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_REPO" || exit 1
# shellcheck source=tests/lib/codex-reviewer-fixture/loop.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/loop.sh"
# shellcheck source=tests/bin/review-groups-run/_lib.sh
. "$AGENTS_ROOT/tests/bin/review-groups-run/_lib.sh"
# shellcheck source=tests/lib/fallback-settle.sh
. "$AGENTS_ROOT/tests/lib/fallback-settle.sh"

export CODEX_REVIEW_MAX_DIFF_LINES=40
REPORT="$CXF_TMP/scan.md"
printf '# Security Scan Report\n\n## Concern Delta\n(none)\n' > "$REPORT"
# fallback_settles <label> <sid> — the settled report of every group takes the round codex could not review.
fallback_settles() {
    cxf_loop security-code "$2" --fallback-brief
    ck "$1: the fallback gets its input" 0 "$L_RC"
    ck "$1: one input per group" 3 "$(printf '%s\n' "$L_OUT" | grep -c '^FALLBACK_INPUT=')"
    fbs_settle "$AGENTS_ROOT" security-code "$L_OUT" "$REPORT"
    cxf_loop security-code "$2" --prestaged-report "$FBS_REPORT" --prestaged-producer security-scanner --prestaged-exec PERFORMED
    ck "$1: the prestaged report settles the round" 0 "$L_RC"
}

case_begin "a-failed-group-hands-over-to-the-fallback" "bin/run-codex-review-loop"
rgt_repo loop one.txt:20 two.txt:20 zzz.txt:20
while IFS='|' read -r label sid knob value secs; do
    cxf_reset "$CXF_LOG_DIR"
    export "$knob=$value"
    CODEX_TIMEOUT_SECS="$secs" cxf_loop security-code "$sid"
    ck "$label: the loop hands over to the fallback" 3 "$L_RC"
    ck "$label: the third group is not reviewed" 2 "$(cxf_calls "$CXF_LOG_DIR")"
    ck "$label: no round is recorded" 0 "$(cxf_rounds "$sid" security-code)"
    fallback_settles "$label" "$sid"
done <<'TABLE'
the second group fails|grp-fail|CXF_RC_2|1|30
the second group times out|grp-time|CXF_SLEEP_2|20|3
TABLE
case_end

case_begin "a-plan-that-lists-a-file-twice-hands-over-to-the-fallback" "bin/run-codex-review-loop"
cxf_reset "$CXF_LOG_DIR"
rgt_break_plan
cxf_loop security-code grp-twice
rgt_mend_plan
ck "the loop hands over to the fallback" 3 "$L_RC"
ck "codex is not called" 0 "$(cxf_calls "$CXF_LOG_DIR")"
fallback_settles "after a refused plan" grp-twice
case_end

case_begin "a-complete-grouped-review-ends-the-loop" "bin/lib/review-groups/run.sh"
PLAN_TEXT="the reasons for this change"
while IFS='|' read -r label sid events names; do
    cxf_reset "$CXF_LOG_DIR"
    printf '# Outline\n\n%s\n' "$PLAN_TEXT" > "$WORKFLOW_PLANS_DIR/$sid-outline.md"
    export CXF_MCP="$events"
    if [ "$sid" = grp-old ]; then
        # A context an earlier version built: it holds the plan itself and has no list of plan files beside it.
        mkdir -p "$(cxf_ctl "$sid")"
        printf '# Outline\n\n%s\n' "$PLAN_TEXT" > "$(cxf_ctl "$sid")/security-code-codex-context.md"
        : > "$(cxf_ctl "$sid")/codex-context.security-code.built"
    fi
    cxf_loop security-code "$sid"
    ck "$label: the review is approved" 0 "$L_RC"
    ck_has "$label: it covers every file" "GROUPED — 3 groups, 3/3 files" "$L_OUT"
    ck_lacks "$label: the plan text is not in the prompt" "$PLAN_TEXT" "$(rgt_prompt 1)"
    ck "$label: the report lists it for every group" "- group 1/3: $names - group 2/3: $names - group 3/3: $names" \
        "$(printf '%s\n' "$L_OUT" | grep '^- group ' | paste -sd' ' -)"
done <<'TABLE'
the reviewer reads the outline|grp-plan|diff-ok plan-read=outline|outline
the reviewer reads no plan file|grp-noplan|diff-ok|none
a context of an earlier version is left|grp-old|diff-ok plan-read=outline|outline
TABLE
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
