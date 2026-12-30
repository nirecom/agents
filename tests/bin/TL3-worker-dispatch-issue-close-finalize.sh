#!/usr/bin/env bash
# tests/bin/TL3-worker-dispatch-issue-close-finalize.sh
# Tests: bin/worker-dispatch/workers/issue-close-finalize.js, bin/worker-dispatch/anchor.js, skills/issue-close-finalize/scripts/run-initial.sh, bin/worker-dispatch.js
# Tags: worker-dispatch, issue-close-finalize, real-environment, anchor-resolution, main-worktree, TL3, scope:issue-specific, test-lang-exception:e2e
# TL3 gap (what even this test does NOT catch):
#   - The happy path of a real close (mutates live issues; stays manual —
#     tests/bin/feature-1673-finalize-multipass.sh covers it with the seam canned).
#   - The operator's real PLANS_DIR / workflow dir (pinned to temp dirs here).
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED
# preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u
# Issue #1673 — TL3, one real seam: a real `phase=initial` dispatch from the real main
# worktree with the real script-checkout / target-main anchors and the real run-initial.sh child;
# anchor derivation and real KEY=VALUE stdout crossing the boundary run for real.
# Safety: the issue number is deliberately unresolvable, so run-initial.sh stops at
# pre-flight/triage; the mutating Steps 4-6 are never reached.
# Gate: RUN_TL3=on, a real `gh` on PATH, and a resolvable main worktree; else 77.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
# TL3 legitimately uses the real gh: take the command guard (#2590) off PATH.
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/command-guard.sh"
command_guard_use_real
command -v gh >/dev/null 2>&1 || exit 77
command -v git >/dev/null 2>&1 || exit 77

DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
[ -f "$DISPATCH_JS" ] || exit 77

TARGET_MAIN_ROOT="$(git -C "$SCRIPT_CHECKOUT_ROOT" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p' | head -1)"
[ -n "$TARGET_MAIN_ROOT" ] || exit 77
[ -d "$TARGET_MAIN_ROOT" ] || exit 77

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; fi
}
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT
PLANS_RAW="$TMPD/plans"; mkdir -p "$PLANS_RAW"
WF_PIN="$(nodepath "$TMPD/wf")"; mkdir -p "$TMPD/wf"   # #2558: worker logs live under the workflow dir
PLANS="$(nodepath "$PLANS_RAW")"
MAIN="$(nodepath "$TARGET_MAIN_ROOT")"

SID="tl3icf"
# Out of any plausible issue range: triage cannot resolve it, so run-initial.sh
# returns STATUS=failed before reaching any mutating step.
UNRESOLVABLE=999999999
CTRL_RAW="$TMPD/wf/$SID.control"; mkdir -p "$CTRL_RAW"
STATE_RAW="$CTRL_RAW/finalize-state-$UNRESOLVABLE.json"
STATE="$(nodepath "$STATE_RAW")"
BIND_RAW="$CTRL_RAW/finalize-binding-$UNRESOLVABLE.json"
PAYLOAD_RAW="$CTRL_RAW/worker-issue-close-finalize-1.json"

printf '%s' "{\"phase\":\"initial\",\"issue_number\":$UNRESOLVABLE,\"root_issue_number\":$UNRESOLVABLE,\"owner_repo\":\"nirecom/agents\",\"state_file_path\":\"$STATE\",\"target_main_root\":\"$MAIN\",\"session_id\":\"$SID\",\"artifact_dir\":\"$PLANS\"}" > "$PAYLOAD_RAW"

DRC=0
DOUT="$(run_with_timeout 180 env -u CLAUDE_CODE_SESSION_ID "WORKFLOW_PLANS_DIR=$PLANS" "WORKFLOW_STATE_DIR=$WF_PIN" \
    node "$(nodepath "$DISPATCH_JS")" issue-close-finalize "$MAIN" "$(nodepath "$PAYLOAD_RAW")" 2>&1)" || DRC=$?

field_of() {
    local v
    v="$(printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1)"
    v="${v%\"}"; v="${v#\"}"
    printf '%s' "$v"
}

# (a) the dispatcher completes and renders the status triple — never a crash
assert_eq "tl3/exit0" "0" "$DRC"
assert_eq "tl3/status-failed" "failed" "$(field_of status)"

# (b) an unresolvable issue must NOT leave a state file behind
assert_eq "tl3/no-state-on-failure" "absent" "$([ -e "$STATE_RAW" ] && echo present || echo absent)"
assert_eq "tl3/no-binding-on-failure" "absent" "$([ -e "$BIND_RAW" ] && echo present || echo absent)"

# (c) only run-initial.sh prints this line, after pre-flight passed: a payload rejected by the
# dispatcher or the worker reports `failed` too, but never with this summary
assert_eq "tl3/summary-from-real-triage" "triage failed for #$UNRESOLVABLE" "$(field_of summary)"

# (d) the run never touched a real session's plans dir
assert_eq "tl3/plans-dir-isolated" "1" \
    "$(ls "$PLANS_RAW" | grep -cv "^$SID-" | { read -r n; [ "$n" -eq 0 ] && echo 1 || echo 0; })"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
