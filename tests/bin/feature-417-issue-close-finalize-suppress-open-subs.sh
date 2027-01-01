#!/usr/bin/env bash
# tests/bin/feature-417-issue-close-finalize-suppress-open-subs.sh
# Tests: bin/github-issues/issue-close-finalize-triage.sh, skills/issue-close-finalize/scripts/run-initial.sh
# Tags: scope:issue-specific
# Tests for issue #417 — /issue-close-finalize must skip (not error) an issue
# that still has OPEN sub-issues, recording a `skipped_open_sub_issues` outcome.
#
# Before #417 OPEN + open sub-issues errored (OPEN:none) instead of skipping; written RED (no such ACTION yet).
# L3 gap (NOT caught): real GitHub API calls and actual issue state transitions.
# Closest-to-action mitigation: manual verification at WORKFLOW_USER_VERIFIED preflight

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIB_SCRIPT="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-close-triage-lib.sh"
FINALIZE_TRIAGE_SCRIPT="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-close-finalize-triage.sh"
MOCK_DIR="$SCRIPT_CHECKOUT_ROOT/tests/fixtures/gh-mock"

# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
unset CLAUDE_CODE_SESSION_ID

# --- Existence gate ---------------------------------------------------------
missing=()
[ -f "$LIB_SCRIPT" ]              || missing+=("bin/github-issues/issue-close-triage-lib.sh")
[ -f "$FINALIZE_TRIAGE_SCRIPT" ]  || missing+=("bin/github-issues/issue-close-finalize-triage.sh")
if [ "${#missing[@]}" -gt 0 ]; then
    for f in "${missing[@]}"; do
        echo "FAIL: precondition missing — $f"
    done
    echo ""
    echo "Results: 0 passed, ${#missing[@]} failed"
    exit 1
fi

for f in gh doc-append git; do
    if [ -f "$MOCK_DIR/$f" ] && [ ! -x "$MOCK_DIR/$f" ]; then
        chmod +x "$MOCK_DIR/$f" 2>/dev/null || true
    fi
done

setup_tmp() {
    TMP="$(mktemp -d)"
    mkdir -p "$TMP/docs/history"
    : > "$TMP/docs/history.md"
    export PATH="$MOCK_DIR:$PATH"
    export GH_MOCK_COMMENT_LOG="$TMP/comments.log"
    : > "$GH_MOCK_COMMENT_LOG"
}

teardown_tmp() {
    if [ -n "${TMP:-}" ] && [ -d "$TMP" ]; then
        rm -rf "$TMP"
    fi
    unset GH_MOCK_COMMENT_LOG
}

run_triage() {
    local scenario="$1"
    local issue_n="${2:-42}"
    unset STATE SENTINEL ACTION NEXT_STEPS
    local out
    if out=$(cd "$TMP" && GH_MOCK_SCENARIO="$scenario" run_with_timeout 15 bash "$FINALIZE_TRIAGE_SCRIPT" "$issue_n" 2>/tmp/f417_err.$$); then
        T_RC=0
    else
        T_RC=$?
    fi
    T_ERR=$(cat /tmp/f417_err.$$ 2>/dev/null); rm -f /tmp/f417_err.$$
    # shellcheck disable=SC1090
    eval "$out" 2>/dev/null
    T_ACTION="${ACTION:-}"
    T_NEXT_STEPS="${NEXT_STEPS:-}"
}

case_begin "open-sub-issues-skip-in-triage" "bin/github-issues/issue-close-finalize-triage.sh"
# ============================================================================
# T1: OPEN issue with open sub-issues → graceful skip (skipped_open_sub_issues)
# ============================================================================
# Before #417: `one_open_subissue` on a non-meta OPEN issue is not routed to a
# dedicated skip action; triage errors or falls through. After #417, triage
# must exit 0 with ACTION=skipped_open_sub_issues and empty NEXT_STEPS, plus a
# stderr warning naming the open sub-issue condition.
setup_tmp
run_triage one_open_subissue 10
if [ "$T_RC" -eq 0 ] \
    && [ "$T_ACTION" = "skipped_open_sub_issues" ] \
    && [ -z "$T_NEXT_STEPS" ] \
    && echo "$T_ERR" | grep -qi "open sub-issue"; then
    pass "T1: OPEN + open sub-issues → skipped_open_sub_issues + warning (#417)"
else
    fail "T1: rc=$T_RC action=$T_ACTION next='$T_NEXT_STEPS' stderr='$T_ERR'"
fi
teardown_tmp
case_end

case_begin "skipped-open-sub-issues-outcome-persists" "bin/github-issues/issue-close-finalize-triage.sh"
# ============================================================================
# T2: outcome JSON records skipped_open_sub_issues for the skipped issue
# ============================================================================
# The write-outcome helper must accept and persist a skipped_open_sub_issues
# state. Uses the --session-id / --out-file form so the test is deterministic.
setup_tmp
OUTCOME="$TMP/session-issue-close-outcome.json"
run_with_timeout 15 node "$SCRIPT_CHECKOUT_ROOT/bin/issue-close-write-outcome.js" \
    --session-id testsid --out-file "$OUTCOME" \
    42 skipped_open_sub_issues skipped skipped skipped skipped >/dev/null 2>&1
if [ -f "$OUTCOME" ] && grep -q '"skipped_open_sub_issues"' "$OUTCOME"; then
    # The state value round-trips; #417 requires the triage/worker to emit it.
    # This half PASSES today (writer is generic) — the RED half is T1.
    pass "T2: outcome JSON persists skipped_open_sub_issues state"
else
    fail "T2: outcome JSON missing skipped_open_sub_issues entry (file=$OUTCOME)"
fi
teardown_tmp
case_end

# #2581: run-initial.sh also prints PR_LIST=. A checkout copy keeps the real find-pr-by-marker.sh
# (so its line format is not assumed here) and stubs every other child.
SHA1=aaaaaaa1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
SHA2=bbbbbbb2bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
SCRIPTS_REL=skills/issue-close-finalize/scripts
CI="$_ISOLATION_TMP_ROOT/checkout"
mkdir -p "$CI/skills/issue-close-finalize" "$CI/bin/github-issues" "$_ISOLATION_TMP_ROOT/target"
cp -R "$SCRIPT_CHECKOUT_ROOT/$SCRIPTS_REL" "$CI/$SCRIPTS_REL"
cp "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/find-pr-by-marker.sh" "$CI/bin/github-issues/"
if [ -d "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" ]; then cp -R "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" "$CI/bin/github-issues/lib"; fi
printf '#!/usr/bin/env bash\necho OWNER_REPO=a/b\n' > "$CI/$SCRIPTS_REL/pre-flight.sh"
printf '#!/usr/bin/env bash\necho PROPOSAL_STATUS=skipped\n' > "$CI/$SCRIPTS_REL/step-g5-loop.sh"
printf '#!/usr/bin/env bash\nprintf "STATE=closed\\nSENTINEL=none\\nACTION=%%s\\nNEXT_STEPS=%%s\\n" "$STUB_ACTION" "$STUB_STEPS"\n' > "$CI/bin/github-issues/issue-close-finalize-triage.sh"
printf '#!/usr/bin/env bash\nexit 0\n' > "$CI/bin/issue-close-gate.sh"
cp "$CI/bin/issue-close-gate.sh" "$CI/bin/github-issues/parent-body-update.sh"

case_begin "run-initial-prints-pr-list" "skills/issue-close-finalize/scripts/run-initial.sh"
# want_list: `number:sha` pairs expected in this order on the one PR_LIST= line; empty = `PR_LIST=`.
while IFS='|' read -r name action steps refs repo newest proposal want_list; do
    setup_tmp
    INIT_OUT="$(FINALIZE_SCRIPTS_DIR="$CI/$SCRIPTS_REL" STUB_ACTION="$action" STUB_STEPS="$steps" \
        GH_MOCK_SCENARIO=closed_no_sentinel GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="$refs" \
        GH_MOCK_PR_MERGE_SHA_FOR_311=$SHA1 GH_MOCK_PR_MERGED_AT_FOR_311=2026-03-01T00:00:00Z \
        GH_MOCK_PR_MERGE_SHA_FOR_322=$SHA2 GH_MOCK_PR_MERGED_AT_FOR_322=2026-03-02T00:00:00Z \
        run_with_timeout 60 bash "$CI/$SCRIPTS_REL/run-initial.sh" --target-main-root "$_ISOLATION_TMP_ROOT/target" 42 42 $repo 2>"$TMP/err")"
    teardown_tmp
    want_lines="$(printf 'STATUS=init_done\nOWNER_REPO=a/b\nTRIAGE_ACTION=%s\nNEXT_STEPS=%s\nPR_NUMBER=%s\nMERGE_COMMIT=%s\nPROPOSAL_STATUS=%s\nPROPOSAL_PARENT=\nSUMMARY=init_done for #42' \
        "$action" "$steps" "${newest%%:*}" "${newest#*:}" "$proposal")"
    if [ "$(grep -v '^PR_LIST=' <<< "$INIT_OUT")" = "$want_lines" ]; then pass "run-initial $name: the other lines are unchanged"
    else fail "run-initial $name: other lines" "$INIT_OUT"; fi
    list="$(grep '^PR_LIST=' <<< "$INIT_OUT")"
    assert_eq "$(grep -c '^PR_LIST=' <<< "$INIT_OUT")" "1"
    rest="${list#PR_LIST=}"; why=""
    [ -n "$want_list" ] || [ -z "$rest" ] || why="not empty"
    for pair in $want_list; do
        for token in "${pair%%:*}" "${pair#*:}"; do [[ "$list" == *"$token"* ]] || why="$why lacks $token"; done
        [[ "$rest" == *"${pair#*:}"* ]] || why="$why ${pair#*:} out of order"
        rest="${rest#*"${pair#*:}"}"
    done
    if [ -n "$list" ] && [ -z "$why" ]; then pass "run-initial $name: PR_LIST"; else fail "run-initial $name: PR_LIST" "$why [$list]"; fi
done <<EOF
two PRs, newest first|resume_j|J,B,G|322 311||322:$SHA2|skipped|311:$SHA1 322:$SHA2
one PR|resume_j|J,B,G|311||311:$SHA1|skipped|311:$SHA1
issue in another repo|resume_j|J|322 311|o/r|322:$SHA2|none|311:$SHA1 322:$SHA2
no PR step|resume_b|B|||:|none|
EOF
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
