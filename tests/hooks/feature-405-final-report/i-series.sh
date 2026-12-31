#!/bin/bash
# I-series: integration invariants
# Tests: skills/worktree-end/SKILL.md, skills/worktree-end/scripts/detect-restart.sh
# Tags: scope:common
#
# R/T renderer tests were removed in #771. The capture step's order and command:
# tests/skills/feature-3331-drivers-release-worktree-end.js (#3331).
#
# Sourced helpers: feature-405-final-report/helpers.sh

. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

test_I3_skill_md_grep_invariant() {
    require_skill_md "I3_skill_md_grep_invariant" || return
    local count
    count="$(grep '^7\. \*\*Final report' "$SKILL_MD" 2>/dev/null | wc -l | tr -d ' ')"
    if [ "$count" = "0" ]; then
        pass "I3: SKILL.md Step 7 Final report heading correctly absent (moved to /session-close)"
    else
        fail "I3: expected 0 occurrences of '7. **Final report' (Step 7 removed in #608), got $count"
    fi
}

# detect-restart.sh failsafe + rules-reason — still relevant; not touched by #771
test_I12_detect_restart_failsafe() {
    local detect_sh="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/detect-restart.sh"
    if [ ! -f "$detect_sh" ]; then
        skip "I12_detect_restart_failsafe (detect-restart.sh not found)"
        return
    fi
    local out
    out="$(run_with_timeout 30 bash -c 'unset AGENTS_MAIN_ROOT; PR_NUMBER="" bash "$1" ""' _ "$detect_sh" 2>/dev/null)"
    local lines; lines="$(printf '%s\n' "$out" | grep -cE '^(cc_restart|vscode_reload|installer_rerun|os_reboot)=not_required\|$')"
    if [ "$lines" = "4" ]; then
        pass "I12: detect-restart.sh fail-safe outputs all 4 categories as not_required|"
    else
        fail "I12: expected 4 not_required| lines, got $lines
$out"
    fi
}

_make_mock_gh() {
    local mock_dir="$1" body="$2"
    mkdir -p "$mock_dir"
    printf '#!/bin/bash\n%s\n' "$body" > "$mock_dir/gh"
    chmod +x "$mock_dir/gh"
    if command -v cygpath >/dev/null 2>&1; then
        cygpath -u "$mock_dir"
    else
        printf '%s' "$mock_dir"
    fi
}

test_I13_detect_restart_rules_reason() {
    local detect_sh="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/detect-restart.sh"
    if [ ! -f "$detect_sh" ]; then
        skip "I13_detect_restart_rules_reason (detect-restart.sh not found)"
        return
    fi
    local mock_dir="$TMPDIR_BASE/mock-gh-i13"
    local mock_posix; mock_posix="$(_make_mock_gh "$mock_dir" 'echo "rules/workflow-off.md"')"

    local out
    out="$(run_with_timeout 30 \
           env PATH="$mock_posix:$PATH" \
           bash "$detect_sh" "999" "$_HELPERS_SCRIPT_CHECKOUT_ROOT" 2>/dev/null)"

    if printf '%s\n' "$out" | grep -qF 'cc_restart=required|rules/ unconditional rule modified in PR (loaded at session start, no paths: key)'; then
        pass "I13: detect-restart.sh unconditional rules/ file → cc_restart=required|rules/ unconditional rule modified in PR"
    else
        fail "I13: expected 'cc_restart=required|rules/ unconditional rule modified in PR (loaded at session start, no paths: key)', got:
$out"
    fi
}

test_I13b_detect_restart_rules_and_claude_priority() {
    local detect_sh="$_HELPERS_SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/detect-restart.sh"
    if [ ! -f "$detect_sh" ]; then
        skip "I13b_detect_restart_rules_and_claude_priority (detect-restart.sh not found)"
        return
    fi
    local mock_dir="$TMPDIR_BASE/mock-gh-i13b"
    local mock_posix; mock_posix="$(_make_mock_gh "$mock_dir" 'printf "CLAUDE.md\nrules/workflow-off.md\n"')"

    local out
    out="$(run_with_timeout 30 \
           env PATH="$mock_posix:$PATH" \
           bash "$detect_sh" "999" "$_HELPERS_SCRIPT_CHECKOUT_ROOT" 2>/dev/null)"

    if printf '%s\n' "$out" | grep -qF 'cc_restart=required|CLAUDE.md modified in PR'; then
        pass "I13b: CLAUDE.md + rules/ → CLAUDE.md arm takes priority"
    else
        fail "I13b: expected 'cc_restart=required|CLAUDE.md modified in PR', got:
$out"
    fi
}

test_I14_dispatcher_propagates_crashed_child_exit_code() {
    local dispatcher="$_HELPERS_SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-405-final-report.sh"
    if [ ! -f "$dispatcher" ]; then
        skip "I14_dispatcher_propagates_crashed_child_exit_code (dispatcher not found)"
        return
    fi

    local work_dir="$TMPDIR_BASE/i14-dispatcher"
    mkdir -p "$work_dir"

    # A synthetic child suite that crashes before printing any PASS:/FAIL:
    # lines (simulates a syntax error / missing dependency / uncaught throw).
    local crashing_child="$work_dir/crashing-child.sh"
    printf '#!/bin/bash\nexit 7\n' > "$crashing_child"
    chmod +x "$crashing_child"

    # Copy the real dispatcher and point its single run_sub call at the
    # crashing child, so the fix under test (run_sub's exit-code capture) is
    # exercised against the actual dispatcher source, not a reimplementation.
    local test_dispatcher="$work_dir/dispatcher.sh"
    awk -v child="$crashing_child" '
        /^run_sub "\$TESTS_DIR\/feature-405-final-report\// {
            if (!done) { print "run_sub \"" child "\""; done=1 }
            next
        }
        { print }
    ' "$dispatcher" > "$test_dispatcher"

    local out rc
    out="$(run_with_timeout 20 bash "$test_dispatcher" 2>&1)"
    rc=$?

    if [ "$rc" -eq 0 ]; then
        fail "I14: dispatcher exited 0 despite a crashing child (exit 7, no PASS:/FAIL: output) — false green; got:
$out"
        return
    fi
    if ! printf '%s\n' "$out" | grep -qF 'FAIL:'; then
        fail "I14: dispatcher exited nonzero ($rc) but printed no FAIL: line for the crashed child; got:
$out"
        return
    fi
    pass "I14: dispatcher exits nonzero and reports a FAIL: line when a child crashes with no output (rc=$rc)"
}

# ============ Run all ============

test_I3_skill_md_grep_invariant

test_I12_detect_restart_failsafe
test_I13_detect_restart_rules_reason
test_I13b_detect_restart_rules_and_claude_priority

test_I14_dispatcher_propagates_crashed_child_exit_code

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit $FAIL
