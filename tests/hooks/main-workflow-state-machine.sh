#!/bin/bash
# Tests: hooks/workflow-state.js, hooks/session-start.js, hooks/workflow-gate.js, hooks/workflow-mark.js
# Tags: workflow, gate, hook, settings, config, scope:common
# Integration regression tests for the Workflow State Machine.
# Covers: state inheritance, cross-repo commits, RESET_FROM, USER_VERIFIED,
# branch isolation, and structure smoke tests.
# Usage: bash tests/hooks/main-workflow-state-machine.sh
#
# Dispatcher: shared helpers/fixtures live in main-workflow-state-machine/common.sh;
# case groups live in state-inheritance.sh, cross-repo-commit.sh, reset-from.sh,
# user-verified.sh, branch-isolation.sh, structure-smoke.sh.
set -euo pipefail

DOTFILES_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
# The harness supplies the case markers below; common.sh's reporters feed its counters.
# shellcheck source=tests/lib/harness.sh
. "$DOTFILES_DIR/tests/lib/harness.sh"
GATE_HOOK="$DOTFILES_DIR/hooks/workflow-gate.js"
MARK_HOOK="$DOTFILES_DIR/hooks/workflow-mark.js"
SESSION_START="$DOTFILES_DIR/hooks/session-start.js"
WORKFLOW_STATE_LIB="$DOTFILES_DIR/hooks/workflow-state.js"
SETTINGS="$DOTFILES_DIR/settings.json"

# ---------------------------------------------------------------------------
# Windows-compatible tmpdir: Node.js and bash must share the same filesystem path
# ---------------------------------------------------------------------------
_NODE_TMPDIR=$(node -e "process.stdout.write(require('os').tmpdir())" 2>/dev/null || echo "")
if [[ "$_NODE_TMPDIR" =~ ^[A-Za-z]: ]]; then
    _DRIVE=$(echo "$_NODE_TMPDIR" | cut -c1 | tr 'A-Z' 'a-z')
    _REST=$(echo "$_NODE_TMPDIR" | cut -c3- | tr '\\' '/')
    _BASH_WIN_TMPDIR="/${_DRIVE}${_REST}"
    TMPDIR_BASE=$(mktemp -d "${_BASH_WIN_TMPDIR}/cctests.XXXXXXXX")
    WORKFLOW_STATE_LIB_NODE=$(echo "$WORKFLOW_STATE_LIB" | sed 's|^/\([a-zA-Z]\)/|\1:/|')
else
    TMPDIR_BASE=$(mktemp -d)
    WORKFLOW_STATE_LIB_NODE="$WORKFLOW_STATE_LIB"
fi
WORKFLOW_DIR="$TMPDIR_BASE/workflow-state"
mkdir -p "$WORKFLOW_DIR"
export WORKFLOW_STATE_DIR="$WORKFLOW_DIR"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# session-start.js writes the global git ignore: keep HOME and git's global config in temp (#2662).
. "$DOTFILES_DIR/tests/lib/git-global-redirect.sh"
. "$DOTFILES_DIR/tests/lib/home-userprofile-pin.sh"
redirect_git_global "$TMPDIR_BASE/git-global"
mkdir -p "$TMPDIR_BASE/home"
pin_home_and_userprofile "$TMPDIR_BASE/home"

# Plans-dir isolation (#1799): supervisor-emit must never write into the
# developer's real ~/.workflow-plans/. Pinned alongside WORKFLOW_STATE_DIR.
WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$WORKFLOW_PLANS_DIR"
export WORKFLOW_PLANS_DIR

# The gate arms only for the repo its own checkout belongs to, so the cases that need an
# armed gate run a copy of this checkout attached to the fixture repo (ARMED_GATE_HOOK).
# shellcheck source=tests/lib/session-repo-fixture.sh
. "$DOTFILES_DIR/tests/lib/session-repo-fixture.sh"
ARMED_GATE_CHECKOUT="$TMPDIR_BASE/armed-gate-checkout"
session_repo_fixture_create "$ARMED_GATE_CHECKOUT" || { echo "FAIL: cannot copy the checkout for the gate"; exit 1; }
ARMED_GATE_HOOK="$(session_repo_fixture_path "$ARMED_GATE_CHECKOUT" hooks/workflow-gate.js)"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)/main-workflow-state-machine"

# shellcheck source=./main-workflow-state-machine/common.sh
. "$SCRIPT_DIR/common.sh"
# shellcheck source=./main-workflow-state-machine/state-inheritance.sh
. "$SCRIPT_DIR/state-inheritance.sh"
# shellcheck source=./main-workflow-state-machine/cross-repo-commit.sh
. "$SCRIPT_DIR/cross-repo-commit.sh"
# shellcheck source=./main-workflow-state-machine/reset-from.sh
. "$SCRIPT_DIR/reset-from.sh"
# shellcheck source=./main-workflow-state-machine/user-verified.sh
. "$SCRIPT_DIR/user-verified.sh"
# shellcheck source=./main-workflow-state-machine/branch-isolation.sh
. "$SCRIPT_DIR/branch-isolation.sh"
# shellcheck source=./main-workflow-state-machine/structure-smoke.sh
. "$SCRIPT_DIR/structure-smoke.sh"

run_state_inheritance_tests
run_cross_repo_commit_tests

# Each known-gap assertion (#3113) sits in its own case, pinned in tests/test-debt-ledger.tsv.
case_begin "l2c-docs-only-cross-repo-block" "hooks/workflow-gate.js"
run_cross_repo_l2c
case_end
case_begin "l2c2-root-readme-docs-only" "hooks/workflow-gate.js"
run_cross_repo_l2c2
case_end
case_begin "l2c3-mixed-docs-only" "hooks/workflow-gate.js"
run_cross_repo_l2c3
case_end
run_cross_repo_rest_tests
case_begin "l2k-junction-docs-approve" "hooks/workflow-gate.js"
run_cross_repo_l2k
case_end
run_cross_repo_l2l

run_reset_from_tests
case_begin "l3a-reset-write-tests-pending" "hooks/workflow-mark.js"
run_reset_from_l3a_write_tests
case_end
case_begin "l3a-reset-user-verification-pending" "hooks/workflow-mark.js"
run_reset_from_l3a_user_verification
case_end
case_begin "l3b-reset-research-pending" "hooks/workflow-mark.js"
run_reset_from_l3b_research
case_end
case_begin "l3b-reset-user-verification-pending" "hooks/workflow-mark.js"
run_reset_from_l3b_user_verification
case_end
run_reset_from_rest_tests

run_user_verified_tests
run_branch_isolation_tests
run_structure_smoke_tests

# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------
echo ""
echo "=== Results ==="
if [ "$ERRORS" -eq 0 ]; then
    echo "All tests passed!"
else
    echo "$ERRORS test(s) failed"
    exit 1
fi
