#!/usr/bin/env bash
# Tests: skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, skills/review-code-security/scripts/run-codex-review-loop.sh, skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: feature-2938, review-record, codex-review-loop, fingerprint, scope:issue-specific, TL2, dup-group-keep:time-hard-limit, feature-2478, feature-3143, cc-fallback
#
# #2938 T5-12: every stage wrapper hands the loop the reviewed-input fingerprint, so the
# first row of a fresh session (no terminal file yet) carries one in all five formats,
# security-code's prestaged ADVANCE row too; when git cannot hash the input the row
# carries fingerprint=null and the wrapper says so on stderr.
# #2478: the three plan wrappers forward --fallback-brief and --prestaged-* to the loop, so a
# CC-fallback round of outline-plan / detail-plan / security-plan is one counted cc-fallback row.
# TL3 gap: a real codex CLI round is not run; the reviewer is the stub of tests/bin/feature-2937-review-loop/fixture.sh.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"

NULL_WARN="warning: reviewed-input fingerprint unavailable; the review record row will carry fingerprint=null"
# A git whose hash-object always fails; every other subcommand is the real git.
REAL_GIT="$(command -v git)"
SHIM="$FX_TMP/git-shim"
mkdir -p "$SHIM"
printf '#!/usr/bin/env bash\n[ "${1:-}" = hash-object ] && exit 1\nexec %q "$@"\n' "$REAL_GIT" > "$SHIM/git"
chmod +x "$SHIM/git"

# has_fp <label> <sid> <fmt> — the last row of the record has a non-null fingerprint.
has_fp() {
    local fp
    fp="$(row "$2" "$3" -1 fingerprint)"
    if [ -n "$fp" ] && [ "$fp" != null ]; then pass "$1"; else fail "$1" "fingerprint=${fp:-<no row>}"; fi
}

case_begin "t5-12-plan-wrappers-record-a-fingerprint" "skills/make-detail-plan/scripts/run-codex-review-loop.sh"
for pair in make-outline-plan:outline-plan make-detail-plan:detail-plan review-plan-security:security-plan; do
    skill="${pair%%:*}"; fmt="${pair#*:}"; sid="fp-$skill"
    seed_sid "$sid"
    st seed "$sid"
    wrap "$skill" "$sid"
    assert_ne "$skill runs (precondition, not HALT)" "4" "$W_RC"
    has_fp "$skill: the first row carries a fingerprint" "$sid" "$fmt"
done
case_end

case_begin "t5-12-review-tests-records-a-fingerprint" "skills/review-tests/scripts/run-codex-review-loop.sh"
seed_sid fp-rt
st seed fp-rt
# review-tests fingerprints the staged diff only; the fixture's change is committed, so stage one.
printf '#!/usr/bin/env bash\necho staged\n' > "$REPO/tests/t-staged.sh"
git -C "$REPO" add tests/t-staged.sh
rt_input fp-rt
# #3143: the fingerprint's detail element reads the CC session's state; bind it to fp-rt for this call only.
CLAUDE_CODE_SESSION_ID=fp-rt wrap review-tests fp-rt
git -C "$REPO" rm -q --cached tests/t-staged.sh
rm -f "$REPO/tests/t-staged.sh"
assert_ne "review-tests runs (precondition, not HALT)" "4" "$W_RC"
has_fp "review-tests: the first row carries a fingerprint" fp-rt test-review
case_end

case_begin "t5-12-security-code-codex-and-prestaged-rows-record-a-fingerprint" "skills/review-code-security/scripts/run-codex-review-loop.sh"
seed_sid fp-sc
st seed fp-sc
wrap review-code-security fp-sc
assert_ne "review-code-security runs (precondition, not HALT)" "4" "$W_RC"
has_fp "security-code: the codex row carries a fingerprint" fp-sc security-code
seed_sid fp-scp
st seed fp-scp
export FX_RV=1
wrap review-code-security fp-scp
unset FX_RV
assert_eq "codex failure is exit 3 (precondition)" "3" "$W_RC"
REP="$FX_TMP/fp-scanner.txt"
delta "$REP" HIGH "[HIGH] C1 | reviewed.txt#5 | correctness | unchecked input reaches the shell"
wrapa review-code-security fp-scp --fallback-brief
assert_eq "the wrapper's --fallback-brief exits 0 (precondition)" "0" "$W_RC"
fbs_settle "$ROOT" security-code "$W_OUT" "$REP"
wrapa review-code-security fp-scp --prestaged-report "$FBS_REPORT" --prestaged-producer security-scanner --prestaged-exec PERFORMED
assert_eq "the prestaged ADVANCE continues with its HIGH (precondition)" "1" "$W_RC"
has_fp "security-code: the prestaged ADVANCE row carries a fingerprint" fp-scp security-code
case_end

case_begin "t5-12-unhashable-input-records-null-and-warns" "skills/review-plan-security/scripts/run-codex-review-loop.sh"
seed_sid fp-null
st seed fp-null
PATH="$SHIM:$PATH" wrap review-plan-security fp-null
assert_ne "review-plan-security runs without a hash (precondition, not HALT)" "4" "$W_RC"
assert_eq "the row carries fingerprint=null" "null" "$(row fp-null security-plan -1 fingerprint)"
assert_contains "and the wrapper warns" "$NULL_WARN" "$W_ERR"
case_end

# plan_wrapper_fallback <skill> <fmt> — through the real stage wrapper: --fallback-brief on a fresh
# state names round 1, and one prestaged fallback report becomes exactly one counted cc-fallback row.
plan_wrapper_fallback() {
    local skill="$1" F="$2" sid="fb-$1" rep
    seed_sid "$sid"
    st seed "$sid"
    wrapa "$skill" "$sid" --fallback-brief
    assert_eq "$skill --fallback-brief on a fresh state: exit 0" "0" "$W_RC"
    assert_eq "$skill --fallback-brief: the first line names round 1" "FALLBACK_ROUND=1" "$(printf '%s\n' "$W_OUT" | tr -d '\r' | sed -n '1p')"
    assert_eq "$skill --fallback-brief persists no round" "absent" "$(clf_read "$(round_file "$sid" "$F")")"
    assert_eq "$skill --fallback-brief adds no row" "0" "$(rows "$sid" "$F")"
    # The report closes the round the brief opened: the brief leaves the record of the version sent (#2929).
    rep="$FX_TMP/$sid-r1.md"
    report "$rep" "$(verdict_of "$F")" "C1. [HIGH] the fallback round bypasses the wrapper"
    FX_RV=1 wrapa "$skill" "$sid" --prestaged-report "$rep" --prestaged-producer "$(producer_of "$F")" --prestaged-exec PERFORMED
    assert_eq "$skill prestaged fallback round 1: exit 1 (continue)" "1" "$W_RC"
    assert_not_contains "$skill: the wrapper forwards the prestaged report" "not permitted" "$W_ERR"
    assert_eq "$skill: exactly one row" "1" "$(rows "$sid" "$F")"
    assert_eq "$skill: the row is the fallback's" "cc-fallback" "$(row "$sid" "$F" 1 source)"
    assert_eq "$skill: the row is (reentry 0, round 1), schema v3 (#2929)" "0|1|3" \
        "$(row "$sid" "$F" 1 reentry)|$(row "$sid" "$F" 1 round)|$(row "$sid" "$F" 1 schema_version)"
    assert_eq "$skill: ROUND_FILE is 1" "1" "$(clf_read "$(round_file "$sid" "$F")")"
}

case_begin "outline-wrapper-forwards-fallback-brief-and-prestaged-round" "skills/make-outline-plan/scripts/run-codex-review-loop.sh"
plan_wrapper_fallback make-outline-plan outline-plan
case_end

case_begin "detail-wrapper-forwards-fallback-brief-and-prestaged-round" "skills/make-detail-plan/scripts/run-codex-review-loop.sh"
plan_wrapper_fallback make-detail-plan detail-plan
case_end

case_begin "security-plan-wrapper-forwards-fallback-brief-and-prestaged-round" "skills/review-plan-security/scripts/run-codex-review-loop.sh"
plan_wrapper_fallback review-plan-security security-plan
case_end

finish
