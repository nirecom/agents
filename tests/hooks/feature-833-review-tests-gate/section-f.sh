# tests/hooks/feature-833-review-tests-gate/section-f.sh
# Tests: hooks/workflow-gate.js, hooks/workflow-state/state-io.js
# Tags: workflow, gate, hook, review-tests, wsid, scope:issue-specific
#
# Section F: wsid (workflow session id) match enforcement at the commit gate.
# Sourced by tests/hooks/feature-833-review-tests-gate.sh; inherits its helpers
# (see that file for PASS/FAIL/TMPDIR_BASE/WORKFLOW_DIR/GATE_HOOK/etc.).
# Expected outcomes: F10 wsid match -> approve; F11 wsid mismatch -> block;
# F12 legacy entry with no wsid field -> approve (backward compat).

# YYYYMMDD for today (local TZ), used to mint test session IDs.
TODAY=$(node -e "const d=new Date(); process.stdout.write(d.getFullYear().toString()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0'));" 2>/dev/null)

# Run workflow-gate.js with CWD changed to plans_dir so the resolver's
# Priority 1 (WORKTREE_NOTES.md in cwd / git common-dir parent) reads from
# the per-test plans_dir we control.
run_gate_wsid() {
    local plans_dir="$1" repo_cwd="$2" json="$3"
    local common_dir main_dir=""
    session_repo_fixture_attach "$GATE_CHECKOUT" "$repo_cwd" 2>/dev/null
    common_dir="$(git -C "$repo_cwd" rev-parse --git-common-dir 2>/dev/null)" || common_dir=""
    if [ -n "$common_dir" ]; then
        main_dir="$(node -e "const p=require('path');process.stdout.write(p.dirname(p.resolve(process.argv[1],process.argv[2])))" -- "$repo_cwd" "$common_dir" 2>/dev/null)" || main_dir=""
    fi
    local env_args=("CLAUDE_PROJECT_DIR=$repo_cwd" "WORKFLOW_STATE_DIR=$WORKFLOW_DIR" "WORKFLOW_PLANS_DIR=$plans_dir")
    [ -n "$main_dir" ] && env_args+=("AGENTS_MAIN_ROOT=$main_dir")
    echo "$json" | (cd "$plans_dir" && run_with_timeout 30 env "${env_args[@]}" node "$GATE_HOOK") 2>/dev/null
}

# Write a workflow state JSON for the gate to consume. Compared to
# state_json_custom, this minimal helper accepts an optional wsid field on
# the review_tests step (empty wsid => field omitted, i.e. legacy entry).
# Args: sid branch manifest_json wsid_or_empty plans_dir
write_state_f() {
    local sid="$1" branch="$2" manifest="$3" wsid="${4:-}" plans_dir="$5"
    local wsid_json=""
    if [ -n "$wsid" ]; then
        wsid_json=", \"wsid\": \"$wsid\""
    fi
    mkdir -p "$WORKFLOW_DIR"
    cat > "$WORKFLOW_DIR/${sid}.json" <<EOF
{
  "version": 1, "session_id": "$sid", "git_branch": "$branch",
  "created_at": "$NOW_ISO",
  "steps": {
    "workflow_init":      {"status": "complete", "updated_at": "$NOW_ISO"},
    "clarify_intent":     {"status": "complete", "updated_at": "$NOW_ISO"},
    "research":          {"status": "complete", "updated_at": "$NOW_ISO"},
    "outline":            {"status": "complete", "updated_at": "$NOW_ISO"},
    "detail":             {"status": "complete", "updated_at": "$NOW_ISO"},
    "branching_complete": {"status": "complete", "updated_at": "$NOW_ISO"},
    "write_tests":        {"status": "complete", "updated_at": "$NOW_ISO"},
    "review_tests":       {"status": "complete", "updated_at": "$NOW_ISO", "review_scope_manifest": $manifest$wsid_json},
    "review_security":    {"status": "complete", "updated_at": "$NOW_ISO"},
    "run_tests":          {"status": "complete", "updated_at": "$NOW_ISO"},
    "docs":               {"status": "complete", "updated_at": "$NOW_ISO"},
    "user_verification":  {"status": "complete", "updated_at": "$NOW_ISO"},
    "cleanup":            {"status": "complete", "updated_at": "$NOW_ISO"},
    "pre_final_report_gate": {"status": "complete", "updated_at": "$NOW_ISO"}
  }
}
EOF
    # #3143: the detail plan compute_manifest's RT_DETAIL hashes, in the gate's plans dir.
    printf '# detail\n' > "$plans_dir/${sid}-detail.md"
    # #2277: approvals hashed against the plans dir the gate runs with (run_gate_wsid).
    WORKFLOW_PLANS_DIR="$plans_dir" run_with_timeout 15 node "$SCRIPT_CHECKOUT_ROOT/tests/lib/plan-approval-fixture.js" \
        inject-complete "$WORKFLOW_DIR/${sid}.json" clarify_intent outline detail >/dev/null 2>&1
}

# ============================================================================
# Section F: wsid match enforcement
# ============================================================================
echo ""
echo "=== Section F: wsid match enforcement ==="

# F10: wsid match -> approve
SID_F10="f10-$$"
WSID_F10="${TODAY}-f10wsid"
PLANS_F10="$TMPDIR_BASE/secF-plans-10"
mkdir -p "$PLANS_F10"
printf "Session-ID: %s\n" "$WSID_F10" > "$PLANS_F10/WORKTREE_NOTES.md"
PAIR_F10="$(setup_linked_worktree "secF-wt10")"
WT_F10="${PAIR_F10#*|}"
stage_test_file "$WT_F10" "tests/example.sh" "echo test F10"
MANIFEST_F10="$(compute_manifest "$WT_F10")"
write_state_f "$SID_F10" "feature/secF-wt10" "$MANIFEST_F10" "$WSID_F10" "$PLANS_F10"
( export WORKFLOW_PLANS_DIR="$PLANS_F10"; glossary_check_record "$SID_F10" "$WT_F10" )  # #2529
RES_F10="$(run_gate_wsid "$PLANS_F10" "$WT_F10" "$(build_gate_json 'git commit -m wip' "$SID_F10" "$WT_F10")")"
if is_approve "$RES_F10"; then
    pass "F10. token matches AND wsid matches -> approve"
else
    fail "F10. expected approve (wsid match), got: $RES_F10"
fi

# F11: wsid mismatch -> block with stale-wsid hint
SID_F11="f11-$$"
WSID_F11_CURRENT="${TODAY}-f11-current"
WSID_F11_STALE="${TODAY}-f11-stale"
PLANS_F11="$TMPDIR_BASE/secF-plans-11"
mkdir -p "$PLANS_F11"
printf "Session-ID: %s\n" "$WSID_F11_CURRENT" > "$PLANS_F11/WORKTREE_NOTES.md"
PAIR_F11="$(setup_linked_worktree "secF-wt11")"
WT_F11="${PAIR_F11#*|}"
stage_test_file "$WT_F11" "tests/example.sh" "echo test F11"
MANIFEST_F11="$(compute_manifest "$WT_F11")"
# Stored wsid is the STALE one (from a previous workflow session).
write_state_f "$SID_F11" "feature/secF-wt11" "$MANIFEST_F11" "$WSID_F11_STALE" "$PLANS_F11"
( export WORKFLOW_PLANS_DIR="$PLANS_F11"; glossary_check_record "$SID_F11" "$WT_F11" )  # #2529: a current glossary_check, so the wsid mismatch is what blocks
RES_F11="$(run_gate_wsid "$PLANS_F11" "$WT_F11" "$(build_gate_json 'git commit -m wip' "$SID_F11" "$WT_F11")")"
if is_block "$RES_F11" && echo "$RES_F11" | grep -qi "stale-wsid\|stale wsid\|wsid"; then
    pass "F11. wsid mismatch -> block with stale-wsid hint"
else
    fail "F11. expected block w/ stale-wsid hint, got: $RES_F11"
fi

# F12: no wsid field (legacy state entry) -> approve (backward compat)
SID_F12="f12-$$"
WSID_F12="${TODAY}-f12wsid"
PLANS_F12="$TMPDIR_BASE/secF-plans-12"
mkdir -p "$PLANS_F12"
printf "Session-ID: %s\n" "$WSID_F12" > "$PLANS_F12/WORKTREE_NOTES.md"
PAIR_F12="$(setup_linked_worktree "secF-wt12")"
WT_F12="${PAIR_F12#*|}"
stage_test_file "$WT_F12" "tests/example.sh" "echo test F12"
MANIFEST_F12="$(compute_manifest "$WT_F12")"
# Empty wsid => write_state_f omits the field entirely (legacy entry).
write_state_f "$SID_F12" "feature/secF-wt12" "$MANIFEST_F12" "" "$PLANS_F12"
( export WORKFLOW_PLANS_DIR="$PLANS_F12"; glossary_check_record "$SID_F12" "$WT_F12" )  # #2529
RES_F12="$(run_gate_wsid "$PLANS_F12" "$WT_F12" "$(build_gate_json 'git commit -m wip' "$SID_F12" "$WT_F12")")"
if is_approve "$RES_F12"; then
    pass "F12. legacy entry (no wsid field) -> approve (backward compat)"
else
    fail "F12. expected approve (legacy backward-compat), got: $RES_F12"
fi
