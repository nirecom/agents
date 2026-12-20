#!/bin/bash
# tests/skills/feature-sweep-hub.sh
# Tests: skills/sweep-worktrees/SKILL.md, skills/sweep/SKILL.md, skills/sweep-branches/SKILL.md, skills/sweep-issues/SKILL.md, skills/sweep-shell-snapshots/SKILL.md
# Tags: sweep, worktree, branch, issues, shell-snapshots, maintenance, frontmatter, tests, scope:common, TL1
#
# Structural tests for the /sweep hub skill and its dispatch targets: file presence and
# frontmatter shape (user-invocable), which the skill host consumes. Prose of the SKILL.md
# bodies is deliberately not asserted (#1452).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SWEEP_HUB="$SCRIPT_CHECKOUT_ROOT/skills/sweep/SKILL.md"
SWEEP_WT="$SCRIPT_CHECKOUT_ROOT/skills/sweep-worktrees/SKILL.md"
SWEEP_BR="$SCRIPT_CHECKOUT_ROOT/skills/sweep-branches/SKILL.md"
SWEEP_IS="$SCRIPT_CHECKOUT_ROOT/skills/sweep-issues/SKILL.md"
SWEEP_SS="$SCRIPT_CHECKOUT_ROOT/skills/sweep-shell-snapshots/SKILL.md"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

# Extract YAML frontmatter (between the first two `---` lines) as plain text.
# Returns empty string if no frontmatter found.
frontmatter_of() {
    local f="$1"
    [ -f "$f" ] || { printf ''; return; }
    awk '
        /^---[[:space:]]*$/ {
            count++
            if (count == 1) { inblock = 1; next }
            if (count == 2) { inblock = 0; exit }
        }
        inblock { print }
    ' "$f"
}

# exists_nonempty <label> <file>
exists_nonempty() {
    if [ ! -f "$2" ]; then
        fail "$1: $2 does not exist"
        return
    fi
    if [ ! -s "$2" ]; then
        fail "$1: $2 is empty"
        return
    fi
    pass "$1"
}

# user_invocable <label> <file>
user_invocable() {
    if [ ! -f "$2" ]; then
        fail "$1: $2 does not exist"
        return
    fi
    local fm
    fm="$(frontmatter_of "$2")"
    if [ -z "$fm" ]; then
        fail "$1: no frontmatter found"
        return
    fi
    case "$fm" in
        *"user-invocable: true"*|*"user-invocable:true"*)
            pass "$1" ;;
        *)
            fail "$1: 'user-invocable: true' not in frontmatter: $fm" ;;
    esac
}

exists_nonempty "T1 sweep_hub_exists_nonempty" "$SWEEP_HUB"
user_invocable "T2 sweep_hub_user_invocable" "$SWEEP_HUB"
exists_nonempty "T3 sweep_worktrees_exists_nonempty" "$SWEEP_WT"
user_invocable "T4 sweep_worktrees_user_invocable" "$SWEEP_WT"
exists_nonempty "T6 sweep_branches_exists_nonempty" "$SWEEP_BR"
exists_nonempty "T9 sweep_issues_exists" "$SWEEP_IS"
user_invocable "T9 sweep_issues_user_invocable" "$SWEEP_IS"
exists_nonempty "T12 sweep_shell_snapshots_exists" "$SWEEP_SS"
user_invocable "T12 sweep_shell_snapshots_user_invocable" "$SWEEP_SS"

# T15-T16 (exact skill-host frontmatter, the forked dispatch family) and T18-T20 (real
# `claude -p` invocation, TL3-gated) live in a sibling part file — rules/coding/file-split.md
# Pattern A. It self-invokes its cases at source time and uses the pass/fail helpers above.
# shellcheck source=tests/skills/feature-sweep-hub/skill-host-integration.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-sweep-hub/skill-host-integration.sh"

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
