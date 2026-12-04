#!/usr/bin/env bash
# filename: tests/hooks/feature-772-session-start-cleanup-inherit.sh
# Tests: hooks/session-start.js
# Tags: session-start, cleanup, inheritance, regression, scope:issue-specific, regression-2304, regression-3196
# TL3 gap: live-host SessionStart firing and CONV_LANG/settings-drift injection are not
# asserted here; C6 is the TL2 runner (live firing: docs/architecture/claude-code/e2e-testing.md).
# #772 regression: an inheriting session must not copy `cleanup` verbatim.
# #3196: after the state copy `cleanup` is always pending — never complete, never skipped.
# #2527: a upstream with cleanup=complete is a delivered session (the v4-to-v5 migration
# backfills merge_to_main=complete), so it is not inherited at all (C1).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SESSION_START="$SCRIPT_CHECKOUT_ROOT/hooks/session-start.js"
WORKFLOW_STATE_LIB="$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state.js"
unset CLAUDE_CODE_SESSION_ID

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

# ---------------------------------------------------------------------------
# Windows-compatible tmpdir shared between bash and Node.js
# ---------------------------------------------------------------------------
_NODE_TMPDIR=$(node -e "process.stdout.write(require('os').tmpdir())" 2>/dev/null || echo "")
if [[ "$_NODE_TMPDIR" =~ ^[A-Za-z]: ]]; then
    _DRIVE=$(echo "$_NODE_TMPDIR" | cut -c1 | tr 'A-Z' 'a-z')
    _REST=$(echo "$_NODE_TMPDIR" | cut -c3- | tr '\\' '/')
    _BASH_WIN_TMPDIR="/${_DRIVE}${_REST}"
    TMPDIR_BASE=$(mktemp -d "${_BASH_WIN_TMPDIR}/cctests772.XXXXXXXX")
else
    TMPDIR_BASE=$(mktemp -d)
fi
WORKFLOW_DIR="$TMPDIR_BASE/workflow-state"
mkdir -p "$WORKFLOW_DIR"
export WORKFLOW_STATE_DIR="$WORKFLOW_DIR"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Plans-dir isolation (#1799): supervisor-emit must never write into the
# developer's real ~/.workflow-plans/. Pinned alongside WORKFLOW_STATE_DIR.
WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$WORKFLOW_PLANS_DIR"
export WORKFLOW_PLANS_DIR

# Use a current timestamp so cleanupZombies(7) does not delete the prior state.
NOW_ISO=$(node -e "console.log(new Date().toISOString())" 2>/dev/null || date -u +"%Y-%m-%dT%H:%M:%SZ")

encode_path() { printf '%s' "$1" | tr -c 'A-Za-z0-9' '-'; }
to_node_path() { echo "$1" | sed 's|^/\([a-zA-Z]\)/|\1:/|'; }

setup_repo() {
    local repo="$TMPDIR_BASE/repo-$RANDOM-$$"
    mkdir -p "$repo"
    git -C "$repo" init -q
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name "Test"
    # Disable global core.hooksPath (points to agents/hooks pre-commit which
    # blocks commits from the main worktree). Per-repo override wins.
    git -C "$repo" config core.hooksPath ""
    echo "init" > "$repo/README.md"
    git -C "$repo" add README.md
    git -C "$repo" commit -q -m "initial" --no-verify
    echo "$repo"
}

write_state_file() {
    local sid="$1" content="$2"
    printf '%s' "$content" > "$WORKFLOW_DIR/${sid}.json"
}

# read_step_field <sid> <step> <field>
# Reads a step field from the raw state file, preferring the legacy top-level
# `steps` map and falling back to `.current.steps`. #1733 made the event stream
# authoritative and `steps` a key of the derived projection; both shapes are
# accepted so this file keeps asserting the INHERITANCE contract rather than the
# storage layout. The downstream's stream shape itself is covered in
# tests/hooks/feature-1733-state-event-stream/session-inherit.sh.
read_step_field() {
    local sid="$1" step="$2" field="$3"
    local f="$WORKFLOW_DIR/${sid}.json"
    [ ! -f "$f" ] && echo "MISSING" && return
    node -e "
try {
  const s = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
  const steps = s.steps || (s.current && s.current.steps);
  const st = steps && steps['$step'];
  const v = st && st['$field'];
  if (v === undefined || v === null) { console.log(''); }
  else { console.log(String(v)); }
} catch (e) { console.log('MISSING'); }
" "$f" 2>/dev/null || echo "MISSING"
}

# Build a "prior session" state JSON with the main workflow steps complete
# and `cleanup` at the specified status.
#
# review_security is deliberately "pending": the inheritance staleness boundary
# is the verification tier (review_security onward), so a prior session sitting
# ON that boundary is not inheritable at all and the cleanup assertions below
# would never be reached. This fixture must stay strictly before the boundary.
# cwd (v1 field, migrated into session_start_context.cwd) names the checkout the upstream ran in:
# without it the downstream's repo-identity verdict is UNKNOWN, the inheritance degrades (#2297),
# and cleanup is not reset.
prior_state_json() {
    local sid="$1" cleanup_status="$2" up_cwd="$3" cwd_field=""
    # An empty up_cwd omits the key: a legacy upstream that records no checkout still passes the
    # context guard on its branch and inherits, and its checkout is then unknown.
    [ -n "$up_cwd" ] && cwd_field=" \"cwd\": \"$up_cwd\","
    cat <<EOF
{
  "version": 1, "session_id": "$sid", "git_branch": "main",$cwd_field
  "created_at": "$NOW_ISO",
  "steps": {
    "research":          {"status": "complete", "updated_at": "$NOW_ISO"},
    "outline":           {"status": "complete", "updated_at": "$NOW_ISO"},
    "detail":            {"status": "complete", "updated_at": "$NOW_ISO"},
    "write_tests":       {"status": "complete", "updated_at": "$NOW_ISO"},
    "review_tests":      {"status": "skipped", "updated_at": "$NOW_ISO"},
    "review_security":   {"status": "pending", "updated_at": null},
    "run_tests":         {"status": "complete", "updated_at": "$NOW_ISO"},
    "docs":              {"status": "complete", "updated_at": "$NOW_ISO"},
    "user_verification": {"status": "pending", "updated_at": null},
    "cleanup":           {"status": "$cleanup_status", "updated_at": "$NOW_ISO"}
  },
  "plan_approvals": {
    "outline": {"source": "confirm-flag-off", "reason": "test fixture", "artifact_sha256": null, "artifact_session_id": null, "artifact_hash_status": "not-applicable", "recorded_at": "$NOW_ISO"},
    "detail":  {"source": "confirm-flag-off", "reason": "test fixture", "artifact_sha256": null, "artifact_session_id": null, "artifact_hash_status": "not-applicable", "recorded_at": "$NOW_ISO"}
  }
}
EOF
}

# The upstream's own SessionStart announce line — the breadcrumb that maps an
# ancestor session id back to its state file.
write_transcript_line() {
    local jsonl_file="$1" sid="$2" state_path="$3"
    mkdir -p "$(dirname "$jsonl_file")"
    printf '%s\n' "{\"type\": \"attachment\", \"attachment\": {\"type\": \"hook_success\", \"hookEvent\": \"SessionStart\", \"stdout\": \"{\\\"additionalContext\\\": \\\"Current workflow session_id: $sid\\\\nState file: $state_path\\\"}\", \"exitCode\": 0, \"command\": \"node session-start.js\"}}" >> "$jsonl_file"
}

# Lineage evidence (#1305): a `forkedFrom` row naming the upstream session.
write_forked_line() {
    local jsonl_file="$1" downstream="$2" upstream="$3"
    mkdir -p "$(dirname "$jsonl_file")"
    printf '{"type":"user","uuid":"u1-%s","sessionId":"%s","forkedFrom":{"sessionId":"%s","messageUuid":"m1"}}\n' \
        "$downstream" "$downstream" "$upstream" >> "$jsonl_file"
}

# Drive: simulate a NEW session starting (with NEW_SID) in a repo that has a
# prior session (PRIOR_SID) recorded in HOME transcript dir. After invocation
# the new session's state file should exist.
run_session_start_new() {
    local repo="$1" new_sid="$2" fake_home="$3"
    # Since #1305 the upstream is reached through the downstream's own transcript, so the
    # payload must carry the two fields that make lineage resolvable at all:
    # `source` (only a continuation may inherit) and `transcript_path`.
    local cwd_enc downstream_tp
    cwd_enc=$(encode_path "$(to_node_path "$repo")")
    downstream_tp="$(to_node_path "$fake_home/.claude/projects/$cwd_enc/${new_sid}.jsonl")"
    echo "{\"session_id\":\"$new_sid\",\"source\":\"resume\",\"transcript_path\":\"$downstream_tp\"}" | \
        HOME="$fake_home" \
        CLAUDE_PROJECT_DIR="$repo" \
        WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        CLAUDE_TRANSCRIPT_BASE_DIR="$(to_node_path "$fake_home/.claude/projects")" \
        run_with_timeout 30 node "$SESSION_START" >"$TMPDIR_BASE/ss-last.out" 2>&1 || true
}

# A pending cleanup alone is also what a failed inheritance leaves behind, so the pending rows
# also need the upstream recorded on the downstream.
recorded_upstream() {
    node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).upstream_session_id||'')}catch(e){console.log('')}" "$(to_node_path "$WORKFLOW_DIR/$1.json")"
}

# A settled cleanup in the v1 fixture reads as delivered (the migration backfills merge_to_main),
# so a skipped cleanup on a still-resumable upstream is recorded through the state API.
skip_prior_cleanup() {
    run_with_timeout 30 node -e "require(process.argv[1]).markStep(process.argv[2],'cleanup','skipped',{skip_reason:'upstream-note'})" \
        "$(to_node_path "$WORKFLOW_STATE_LIB")" "$PRIOR_SID" || fail "fixture: could not skip cleanup on $PRIOR_SID"
}

# expect_pending_cleanup <label> — asserts on the NEW_SID / PRIOR_SID pair just run.
expect_pending_cleanup() {
    local label="$1" status reason up
    status="$(read_step_field "$NEW_SID" "cleanup" "status")"
    reason="$(read_step_field "$NEW_SID" "cleanup" "skip_reason")"
    up="$(recorded_upstream "$NEW_SID")"
    if [ "$status" = "pending" ] && [ -z "$reason" ] && [ "$up" = "$PRIOR_SID" ]; then
        pass "$label → inherited, cleanup=pending with no skip_reason"
    else
        fail "$label: expected cleanup=pending, empty skip_reason, upstream=$PRIOR_SID; got status=$status skip_reason=$reason upstream=$up"
    fi
}

# Set up: prior session with given cleanup status, run new session-start,
# return path to new state file for reading.
# Args: <test_id> <prior_cleanup_status> [extra_prior_state_overrides_step] [override_status]
setup_prior_and_new() {
    local tid="$1" prior_cleanup="$2"
    PRIOR_SID="${tid}-prior-$(printf '%04x%04x' $RANDOM $RANDOM)"
    NEW_SID="${tid}-new-$(printf '%04x%04x' $RANDOM $RANDOM)"
    FAKE_HOME="$TMPDIR_BASE/home-${tid}"
    REPO="$(setup_repo)"
    # The cwd of getCurrentContext() will be REPO; the transcript dir is HOME/.claude/projects/<encoded-cwd>/
    local cwd_enc
    cwd_enc=$(encode_path "$(to_node_path "$REPO")")
    mkdir -p "$FAKE_HOME/.claude/projects/$cwd_enc"
    write_state_file "$PRIOR_SID" "$(prior_state_json "$PRIOR_SID" "$prior_cleanup" "${PRIOR_UP_CWD-$(to_node_path "$REPO")}")"
    write_transcript_line "$FAKE_HOME/.claude/projects/$cwd_enc/${PRIOR_SID}.jsonl" \
        "$PRIOR_SID" "$(to_node_path "$WORKFLOW_DIR/${PRIOR_SID}.json")"
    # #1305: the new session must be able to prove the prior one is its own
    # ancestor. Without this forkedFrom row there is no upstream to inherit from.
    write_forked_line "$FAKE_HOME/.claude/projects/$cwd_enc/${NEW_SID}.jsonl" \
        "$NEW_SID" "$PRIOR_SID"
}

# ============================================================================
# Normal cases
# ============================================================================

# C1: Prior cleanup=complete is a delivered session (migration backfills merge_to_main) →
# not inherited: new cleanup stays pending (never complete, #772) and
# research/outline/detail are not inherited either.
setup_prior_and_new "c1" "complete"
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
CLEANUP_STATUS="$(read_step_field "$NEW_SID" "cleanup" "status")"
RESEARCH="$(read_step_field "$NEW_SID" "research" "status")"
OUTLINE="$(read_step_field "$NEW_SID" "outline" "status")"
DETAIL="$(read_step_field "$NEW_SID" "detail" "status")"
if [ "$CLEANUP_STATUS" = "pending" ] && [ "$RESEARCH" = "pending" ] && [ "$OUTLINE" = "pending" ] && [ "$DETAIL" = "pending" ]; then
    pass "C1: prior cleanup=complete (delivered) → not inherited: cleanup=pending (never complete), research/outline/detail=pending"
else
    fail "C1: expected cleanup=pending and research=outline=detail=pending, got cleanup=$CLEANUP_STATUS research=$RESEARCH outline=$OUTLINE detail=$DETAIL"
fi

# C2: Prior cleanup=pending stays pending (#3196)
setup_prior_and_new "c2" "pending"
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
expect_pending_cleanup "C2: prior cleanup=pending"

# ============================================================================
# Edge cases
# ============================================================================

# C3: Prior cleanup=in_progress → new session cleanup=pending
setup_prior_and_new "c3" "in_progress"
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
expect_pending_cleanup "C3: prior cleanup=in_progress"

# C9: Prior cleanup=skipped → the skip does not travel
setup_prior_and_new "c9" "pending"
skip_prior_cleanup
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
expect_pending_cleanup "C9: prior cleanup=skipped"

# C8: the other side of the contract — an upstream whose checkout is unknown inherits degraded
# (#2297), so the downstream still has its own worktree to tear down: cleanup stays pending.
PRIOR_UP_CWD="" setup_prior_and_new "c8" "pending"
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
CLEANUP_STATUS="$(read_step_field "$NEW_SID" "cleanup" "status")"
# The row also needs the hook's own notice naming the degraded granularity.
C8_UP="$(recorded_upstream "$NEW_SID")"
if [ "$CLEANUP_STATUS" = "pending" ] && [ "$C8_UP" = "$PRIOR_SID" ] \
   && grep -q "at granularity context-independent-only" "$TMPDIR_BASE/ss-last.out"; then
    pass "C8: degraded inheritance (upstream checkout unknown) → upstream recorded, granularity context-independent-only, cleanup=pending"
else
    fail "C8: expected cleanup=pending, upstream_session_id=$PRIOR_SID and a context-independent-only notice, got status=$CLEANUP_STATUS upstream=$C8_UP"
fi

# C4: Other steps (research/outline/detail) inherited unchanged
setup_prior_and_new "c4" "pending"
skip_prior_cleanup
run_session_start_new "$REPO" "$NEW_SID" "$FAKE_HOME"
RESEARCH="$(read_step_field "$NEW_SID" "research" "status")"
OUTLINE="$(read_step_field "$NEW_SID" "outline" "status")"
DETAIL="$(read_step_field "$NEW_SID" "detail" "status")"
if [ "$RESEARCH" = "complete" ] && [ "$OUTLINE" = "complete" ] && [ "$DETAIL" = "complete" ]; then
    pass "C4: other steps (research+outline+detail) inherited unchanged as complete"
else
    fail "C4: expected research=outline=detail=complete, got research=$RESEARCH outline=$OUTLINE detail=$DETAIL"
fi

# C7 (#2304): the C4 downstream names its upstream and bounds the copied stream; the cleanup
# reset sits after the boundary, so the copy itself still holds the upstream's cleanup record.
C7_OUT=$(node -e "
const s = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
const b = s.upstream_copy_seq;
const post = (s.events || []).filter((e) => e.seq > b && e.step === 'cleanup').map((e) => e.kind).join('+');
console.log('upstream=' + (s.upstream_session_id === process.argv[2]) + ' boundary=' + (typeof b === 'number' && b > 0) + ' post_cleanup=' + post);
" "$(to_node_path "$WORKFLOW_DIR/${NEW_SID}.json")" "$PRIOR_SID" 2>&1)
if [ "$C7_OUT" = "upstream=true boundary=true post_cleanup=step_annotations_cleared+step_status" ]; then
    pass "C7: downstream records upstream_session_id and upstream_copy_seq; the cleanup reset follows the boundary"
else
    fail "C7: expected 'upstream=true boundary=true post_cleanup=step_annotations_cleared+step_status', got '$C7_OUT'"
fi

# ============================================================================
# additionalContext contract (TL2)
# ============================================================================

# C6: session-start.js emits the session_id line into additionalContext.
# This is the observable seam for that contract: the hook's own stdout. The
# former TL3 assertion (SS-E2 in tests/hooks/TL3-hook-session-start/main.sh) asserted
# the same string against `claude -p --output-format json` output, where
# additionalContext never appears — wrong layer, permanently red (#1619/#1648).
C6_SID="c6-$(printf '%04x%04x' $RANDOM $RANDOM)"
C6_REPO="$(setup_repo)"
C6_HOME="$TMPDIR_BASE/home-c6"
mkdir -p "$C6_HOME/.claude/projects"
C6_OUT=$(echo "{\"session_id\":\"$C6_SID\"}" | \
    HOME="$C6_HOME" \
    CLAUDE_PROJECT_DIR="$C6_REPO" \
    WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
    CLAUDE_TRANSCRIPT_BASE_DIR="$(to_node_path "$C6_HOME/.claude/projects")" \
    run_with_timeout 30 node "$SESSION_START" 2>/dev/null || true)
C6_CTX=$(printf '%s' "$C6_OUT" | node -e "
let d='';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  try { process.stdout.write(String(JSON.parse(d.trim()).additionalContext || '')); }
  catch (e) { process.stdout.write(''); }
});
" 2>/dev/null || true)
if printf '%s' "$C6_CTX" | grep -qF "Current workflow session_id: $C6_SID"; then
    pass "C6: additionalContext contains 'Current workflow session_id: <sid>'"
else
    fail "C6: additionalContext missing session_id line. got: $C6_CTX"
fi

# ============================================================================
# Regression gating — a pending cleanup does not block a commit inside a worktree
# ============================================================================

# C5 (#3196): the commit gate defers a pending cleanup in a linked worktree. The main checkout
# row is the control: the same state is blocked there, so the worktree row is not vacuous.
C5_REPO="$(setup_repo)"
C5_WT="$TMPDIR_BASE/wt-c5-$$"
git -C "$C5_REPO" worktree add -q -b feature/c5 "$(to_node_path "$C5_WT")"
C5_OUT=$(run_with_timeout 30 node -e "
const { collectIncompleteSteps } = require(process.argv[1]);
const blocked = (repoDir) => collectIncompleteSteps({
  state: { steps: { cleanup: { status: 'pending' } } }, commitSnapshot: null, sessionId: 'c5-gate',
  repoDir, docsOnly: false, isWip: false, skippable: [],
}).incomplete.includes('cleanup');
console.log('main=' + blocked(process.argv[2]) + ' worktree=' + blocked(process.argv[3]));
" "$(to_node_path "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate/commit-gate-steps.js")" \
    "$(to_node_path "$C5_REPO")" "$(to_node_path "$C5_WT")" 2>&1)
if [ "$C5_OUT" = "main=true worktree=false" ]; then
    pass "C5: pending cleanup blocks a main-checkout commit and is deferred in a linked worktree"
else
    fail "C5: expected 'main=true worktree=false', got '$C5_OUT'"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
