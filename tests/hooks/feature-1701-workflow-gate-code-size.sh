#!/bin/bash
# tests/hooks/feature-1701-workflow-gate-code-size.sh
# Tests: hooks/workflow-gate.js, hooks/workflow-gate/code-size-gate.js, bin/review-code-size
# Tags: workflow-gate, hook, gate2, code-size, file-split, scope:issue-specific
# Serial: #1799 case 5/14 ("WIP commit + staged 501-line .js -> still blocked") was reported flaky under 8-lane parallel load; 18 consecutive clean reruns across two diagnostic passes could not reproduce it, so no root cause was isolated. This header is a mitigation (route to run-all.sh's serial lane on the suspicion the flake was load-related), not a confirmed fix — if it recurs even serialized, that rules out load and root-cause investigation should resume.
#
# Issue #1701 — Gate 2 hard-blocks `git commit` on a STAGED code file over the 500-line HARD limit (rules/coding/file-split.md), delegating to hooks/workflow-gate/code-size-gate.js -> bash bin/review-code-size --staged.
# TL3 gap: whether the PreToolUse hook fires for a real git commit and whether settings.json registers it for the Bash tool — checked at WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh, category hook-registration).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi
HOOK_JS="${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/workflow-gate.js"
GATE_MODULE="${SCRIPT_CHECKOUT_ROOT}/hooks/workflow-gate/code-size-gate.js"

# Pre-implementation skip gate: Gate 2 lives in hooks/workflow-gate/code-size-gate.js — until that module exists there is nothing to assert, so exit 77 (run-all.sh treats it as SKIP).
if [ ! -f "$GATE_MODULE" ]; then
    echo "SKIP: hooks/workflow-gate/code-size-gate.js not present yet (issue #1701 not implemented)"
    exit 77
fi
if [ ! -f "$HOOK_JS" ]; then
    echo "SKIP: hooks/workflow-gate.js not present"
    exit 77
fi

# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(node -e "const os=require('os'),path=require('path'),fs=require('fs');const d=path.join(os.tmpdir(),'gate2-'+process.pid).replace(/\\\\/g,'/');fs.mkdirSync(d,{recursive:true});console.log(d);" 2>/dev/null)"
[ -z "$TMPDIR_BASE" ] && TMPDIR_BASE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Plans-dir isolation (#1799): supervisor-emit must never write into the developer's real ~/.workflow-plans/ — pinned alongside WORKFLOW_STATE_DIR.
WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$WORKFLOW_PLANS_DIR"
export WORKFLOW_PLANS_DIR
# isolation (#2512): the state dir is pinned file-wide too, not only per hook call.
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow-state"
mkdir -p "$WORKFLOW_STATE_DIR"

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

to_node_path() {
    if command -v cygpath >/dev/null 2>&1; then
        cygpath -m "$1"
    else
        echo "$1"
    fi
}

make_lines() {
    local n="$1" i
    for ((i = 1; i <= n; i++)); do echo "line $i"; done
}

fresh_workflow_dir() {
    local d="$TMPDIR_BASE/wf-$RANDOM-$$"
    mkdir -p "$d"
    to_node_path "$d"
}

# write_complete_state <wfdir> <sid> [cwd] — all steps complete; [cwd] is the session-start
# repo that seeds the WF target repo set (#1633). Without it the set is unknown.
write_complete_state() {
    local wfdir="$1" sid="$2" cwd="${3:-}"
    STATE_CWD="$cwd" node - <<NODEEOF
const fs = require('fs');
const path = require('path');
const { VALID_STEPS } = require('$_SCRIPT_CHECKOUT_ROOT_NODE/hooks/workflow-state.js');
const steps = {};
const now = new Date().toISOString();
for (const s of VALID_STEPS) steps[s] = { status: 'complete', updated_at: now };
const state = { version: 1, session_id: '$sid', created_at: now, steps };
if (process.env.STATE_CWD) state.cwd = process.env.STATE_CWD;
fs.writeFileSync(path.join('$wfdir', '$sid' + '.json'), JSON.stringify(state, null, 2));
NODEEOF
    # A gated `complete` counts only with a plan-approval record (#2277); without it the step
    # scan blocks every case that should approve, masking the Gate 2 verdict under test.
    node "$_SCRIPT_CHECKOUT_ROOT_NODE/tests/lib/plan-approval-fixture.js" inject \
        "$wfdir/$sid.json" clarify_intent outline detail >/dev/null
    # #3143: review_tests complete counts only with the v3 review-scope manifest of the repo under test.
    node "$_SCRIPT_CHECKOUT_ROOT_NODE/tests/lib/review-scope-fixture.js" inject \
        "$wfdir/$sid.json" "$(cat "$REPO_UNDER_TEST_FILE")" >/dev/null
}

write_workflow_off_marker() {
    local wfdir="$1" sid="$2"
    printf '{"set_at":"2026-01-01T00:00:00Z"}\n' > "$wfdir/$sid.workflow-off"
}

# Checkout fixtures. The hook decides both things from the checkout it is launched from (CPR-SC):
#   1. Gate 2 is armed unless every commit lands outside the WF target repo set (#1633: the
#      state's session-start cwd plus intent worktrees) — no cwd, the set is unknown and armed.
#   2. resolveScriptCheckoutRoot() — bin/review-code-size is the one inside that checkout.
# run_hook therefore launches a copy of this checkout attached to the repo under test.
# AGENTS_MAIN_ROOT (the cfg dir) only supplies the settings file.
# ---------------------------------------------------------------------------
# shellcheck source=tests/lib/session-repo-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/session-repo-fixture.sh"
# shellcheck source=tests/lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"
GATE_CHECKOUT="$TMPDIR_BASE/gate-checkout"
session_repo_fixture_create "$GATE_CHECKOUT" || { echo "FAIL: cannot copy the checkout for the gate"; exit 1; }
# setup_repo runs in a command substitution, so the repo under test is handed over in a file.
REPO_UNDER_TEST_FILE="$TMPDIR_BASE/repo-under-test"

# Plain dir: the unmodified copy (real bin/review-code-size) is used, Gate 2 armed.
make_plain_cfg_root() {
    local d="$TMPDIR_BASE/cfg-$1"
    mkdir -p "$d"
    to_node_path "$d"
}

# Own copy of the checkout without bin/review-code-size: run_hook launches the hook from
# this dir, so bin/review-code-size is whatever the case puts there (or nothing at all).
make_marker_cfg_root() {
    local d="$TMPDIR_BASE/cfg-$1"
    session_repo_fixture_create "$d" || return 1
    rm -f "$d/bin/review-code-size"
    to_node_path "$d"
}

# A separate git repo used as the "agents session repo" so that the repo being
# committed to is recognised as a DIFFERENT repo (cross-repo bypass).
make_foreign_git_cfg_root() {
    local d="$TMPDIR_BASE/cfg-$1"
    mkdir -p "$d"
    git -C "$d" init -q -b main
    git -C "$d" config user.email "test@example.com"
    git -C "$d" config user.name "Test"
    git -C "$d" config core.hooksPath /dev/null
    echo "x" > "$d/README.md"
    git -C "$d" add README.md
    git -C "$d" commit -q -m "init"
    to_node_path "$d"
}

setup_repo() {
    local name="$1"
    local repo="$TMPDIR_BASE/$name"
    mkdir -p "$repo"
    git -C "$repo" init -q -b main
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name "Test"
    git -C "$repo" config core.hooksPath /dev/null
    git -C "$repo" config core.autocrlf false
    mkdir -p "$repo/docs"
    echo "init" > "$repo/README.md"
    echo "doc" > "$repo/docs/notes.md"
    git -C "$repo" add README.md docs/notes.md
    git -C "$repo" commit -q -m "initial"
    to_node_path "$repo" > "$REPO_UNDER_TEST_FILE"
    to_node_path "$repo"
}

json_quote() {
    node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$1"
}

build_commit_payload() {
    local sid="$1" repo="$2" cmd_template="${3:-}"
    local cmd
    if [ -n "$cmd_template" ]; then cmd="$cmd_template"; else cmd="git -C $repo commit -m \"test\""; fi
    printf '{"session_id":%s,"tool_name":"Bash","tool_input":{"command":%s}}' \
        "$(json_quote "$sid")" "$(json_quote "$cmd")"
}

HOOK_OUT=""
HOOK_RC=0
# The gate's inner 3 s budget fails open on a timeout; under host load an incidental timeout would
# flip a block case to approve. Re-run such an attempt (bounded); case 11 sets 0 to keep its timeout.
HOOK_TIMEOUT_RETRIES=2
# run_hook <payload> <wfdir> <cfgdir> [extra KEY=VALUE ...]
run_hook() {
    local attempt
    for ((attempt = 0; attempt <= HOOK_TIMEOUT_RETRIES; attempt++)); do
        run_hook_once "$@"
        echo "$HOOK_OUT" | grep -qE 'review-code-size --staged timed out|ETIMEDOUT' || return 0
        ((attempt < HOOK_TIMEOUT_RETRIES)) || return 0
        echo "    note: incidental review-code-size timeout, retrying (attempt $((attempt + 1)))" >&2
    done
}

run_hook_once() {
    local payload="$1" wfdir="$2" cfg="$3"; shift 3
    # The launched checkout belongs to the repo under test, except when the cfg dir is itself a
    # git repo: then it belongs to that foreign repo (the cross-repo case).
    local checkout="$GATE_CHECKOUT" owner
    owner="$(cat "$REPO_UNDER_TEST_FILE")"
    [ -f "$cfg/hooks/workflow-gate.js" ] && checkout="$cfg"
    [ -d "$cfg/.git" ] && owner="$cfg"
    HOOK_RC=0
    if ! session_repo_fixture_attach "$checkout" "$owner"; then
        HOOK_RC=1; HOOK_OUT="fixture: cannot attach $checkout to $owner"; return
    fi
    HOOK_OUT="$(printf '%s' "$payload" | run_with_timeout 60 \
        env -u CODE_FILE_EXTENSIONS \
        "AGENTS_MAIN_ROOT=$cfg" \
        "WORKFLOW_STATE_DIR=$wfdir" \
        "$@" \
        node "$(session_repo_fixture_path "$checkout" hooks/workflow-gate.js)" 2>&1)" || HOOK_RC=$?
}

assert_approve() {
    local label="$1"
    if [ "$HOOK_RC" -ne 0 ]; then fail "$label: hook crashed rc=$HOOK_RC" "$HOOK_OUT"; return 1; fi
    if echo "$HOOK_OUT" | grep -q '"decision":"approve"'; then
        pass "$label"
    else
        fail "$label: expected approve" "$HOOK_OUT"
    fi
}

assert_block() {
    local label="$1" needle="${2:-}"
    if [ "$HOOK_RC" -ne 0 ]; then fail "$label: hook crashed rc=$HOOK_RC" "$HOOK_OUT"; return 1; fi
    if ! echo "$HOOK_OUT" | grep -q '"decision":"block"'; then
        fail "$label: expected block" "$HOOK_OUT"
        return 1
    fi
    if [ -n "$needle" ] && ! echo "$HOOK_OUT" | grep -qi -- "$needle"; then
        fail "$label: block reason missing '$needle'" "$HOOK_OUT"
        return 1
    fi
    pass "$label"
}

# ============================================================================
# Cases — sourced fragments (Pattern A split; rules/coding/file-split.md)
# ============================================================================
FRAGMENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-1701-workflow-gate-code-size"
# shellcheck source=tests/hooks/feature-1701-workflow-gate-code-size/gate-behavior.sh
. "$FRAGMENT_DIR/gate-behavior.sh"
# shellcheck source=tests/hooks/feature-1701-workflow-gate-code-size/infra-and-config.sh
. "$FRAGMENT_DIR/infra-and-config.sh"

if command -v timeout >/dev/null 2>&1; then
    if [ -z "${_GATE2_E2E_INNER:-}" ]; then
        _GATE2_E2E_INNER=1 timeout 300 bash "$0" "$@"
        exit $?
    fi
fi

case_begin "hard-limit-staged-file-blocks" "hooks/workflow-gate/code-size-gate.js"
test_1_hard_limit_block
case_end
case_begin "under-limit-file-approves" "bin/review-code-size"
test_2_ok_300_lines
case_end
case_begin "untracked-only-oversize-approves" "hooks/workflow-gate/code-size-gate.js"
test_3_untracked_only_approves
case_end
case_begin "workflow-off-marker-bypasses" "hooks/workflow-gate.js"
test_4_workflow_off_bypass
case_end
case_begin "wip-commit-does-not-bypass" "hooks/workflow-gate/code-size-gate.js"
test_5_wip_does_not_bypass
case_end
case_begin "cross-repo-commit-bypasses" "hooks/workflow-gate.js"
test_6_cross_repo_bypass
case_end
case_begin "no-state-cwd-blocks" "hooks/workflow-gate.js"
test_6b_no_cwd_blocks
case_end
case_begin "split-file-passes" "bin/review-code-size"
test_7_split_passes
case_end
case_begin "bash-missing-blocks" "hooks/workflow-gate/code-size-gate.js"
test_8_bash_missing_blocks
case_end
case_begin "review-script-missing-blocks" "hooks/workflow-gate/code-size-gate.js"
test_9_script_missing_blocks
case_end
case_begin "unexpected-exit-blocks" "hooks/workflow-gate/code-size-gate.js"
test_10_unexpected_exit_blocks
case_end
case_begin "hung-review-fails-open-at-own-timeout" "hooks/workflow-gate/code-size-gate.js"
test_11_hung_review_fails_open
case_end
case_begin "process-env-extensions-ignored" "hooks/workflow-gate/code-size-gate.js"
test_12_env_var_ignored
case_end
case_begin "dotenv-extensions-honoured" "hooks/workflow-gate/code-size-gate.js"
test_13_env_from_dotenv
case_end
case_begin "no-dotenv-uses-defaults" "hooks/workflow-gate/code-size-gate.js"
test_14_no_dotenv
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit $FAIL
