
# tests/bin/refactor-enforce-worktree-positive-allow/l3-713.sh
# Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/main-worktree-allows/standard.js, hooks/lib/strip-quoted-args.js, hooks/lib/quote-spans.js
# Tags: worktree, enforce, hook, issue-create, quote-spans, scope:issue-specific
#
# Sourced by tests/bin/refactor-enforce-worktree-positive-allow.sh.
# L3 — #713 / #2831: enforce-worktree no longer gates issue filing (enforce-issue-create.js owns it).
# DQ-newline folding is covered indirectly in L3.46 / L3.48; direct: tests/hooks/unit-quote-spans*.sh.

test_l3_36_issue_2831_bare_create_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_36_issue_2831_bare_create_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-36")"
    local cmd='gh issue create --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.36 #2831: bare gh issue create from main: allowed (no session-scope gate)"
    else
        fail "L3.36 #2831: bare gh issue create from main should allow ($out)"
    fi
}

test_l3_37_issue_713_msys_prefix_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_37_issue_713_msys_prefix_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-37")"
    local cmd='MSYS_NO_PATHCONV=1 gh issue create --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.37 #713: MSYS_NO_PATHCONV=1 gh issue create from main: allowed"
    else
        fail "L3.37 #713: MSYS prefix gh issue create from main should allow ($out)"
    fi
}

test_l3_38_issue_2831_bare_create_not_blocked_by_skill_gate() {
    require_file "$GUARD_JS" "test_l3_38_issue_2831_bare_create_not_blocked_by_skill_gate" || return
    local repo; repo="$(setup_main_checkout "l3-38")"
    local cmd='gh issue create --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if echo "$out" | grep -q 'ISSUE_CREATE_SKILL'; then
        fail "L3.38 #2831: enforce-worktree still emits the ISSUE_CREATE_SKILL gate message ($out)"
    elif guard_decision "$out"; then
        pass "L3.38 #2831: no ISSUE_CREATE_SKILL gate message, create allowed from main"
    else
        fail "L3.38 #2831: bare gh issue create from main blocked for another reason ($out)"
    fi
}

test_l3_39_issue_713_bare_gh_issue_create_allowed_from_linked() {
    require_file "$GUARD_JS" "test_l3_39_issue_713_bare_gh_issue_create_allowed_from_linked" || return
    local pair; pair="$(setup_linked_worktree "l3-39")"
    local wt="${pair#*|}"
    local cmd='gh issue create --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$wt" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.39 #713: bare gh issue create from linked worktree: allowed"
    else
        fail "L3.39 #713: bare gh issue create from linked worktree should allow ($out)"
    fi
}

test_l3_40_issue_1978_cross_repo_create_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_40_issue_1978_cross_repo_create_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-40")"
    local cmd='gh issue create --repo example-owner/unmanaged-repo --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.40 #1978: cross-repo gh issue create --repo <unmanaged> from main: allowed"
    else
        fail "L3.40 #1978: cross-repo gh issue create from main should allow (regression) ($out)"
    fi
}

test_l3_41_issue_659_multiline_body_not_blocked_from_main() {
    require_file "$GUARD_JS" "test_l3_41_issue_659_multiline_body_not_blocked_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-41")"
    local body; body="$(printf 'line1\nrm -rf /\nline3')"
    local cmd; cmd="gh issue create --title T --body \"$body\""
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.41 #659: multi-line BODY with rm-rf-like token from main: allowed"
    else
        fail "L3.41 #659: multi-line BODY false-positive — create should allow ($out)"
    fi
}

test_l3_42_issue_1978_cross_repo_short_flag_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_42_issue_1978_cross_repo_short_flag_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-42")"
    local cmd='gh issue create -R example-owner/unmanaged-repo --title T --body B'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.42 #1978: cross-repo gh issue create -R <unmanaged> from main: allowed"
    else
        fail "L3.42 #1978: cross-repo -R create from main should allow (regression) ($out)"
    fi
}

test_l3_43_issue_2831_create_mixed_with_main_write_blocked() {
    require_file "$GUARD_JS" "test_l3_43_issue_2831_create_mixed_with_main_write_blocked" || return
    local repo; repo="$(setup_main_checkout "l3-43")"
    local cmd='gh issue create --title T --body B && echo x > README.md'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        fail "L3.43 #2831: create chained with a main-worktree file write should BLOCK ($out)"
    else
        pass "L3.43 #2831: create && file write in main still blocked (exemption is creates-only)"
    fi
}

test_l3_44_issue_713_other_gh_kinds_unaffected_main_in_session() {
    require_file "$GUARD_JS" "test_l3_44_issue_713_other_gh_kinds_unaffected_main_in_session" || return
    local repo; repo="$(setup_main_checkout "l3-44")"
    local cmd='gh api -X PATCH repos/owner/repo/issues/1'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.44 #713: gh api -X PATCH from main (in session-scope): allowed"
    else
        fail "L3.44 #713: gh api PATCH from main should allow (regression) ($out)"
    fi
}

test_l3_45_issue_713_other_gh_kinds_unaffected_linked() {
    require_file "$GUARD_JS" "test_l3_45_issue_713_other_gh_kinds_unaffected_linked" || return
    local pair; pair="$(setup_linked_worktree "l3-45")"
    local wt="${pair#*|}"
    local cmd='gh pr merge 1 --squash'
    local out
    out="$(run_bash_guard "$cmd" "$wt" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.45 #713: gh pr merge from linked worktree: allowed (regression)"
    else
        fail "L3.45 #713: gh pr merge from linked worktree should allow (regression) ($out)"
    fi
}

test_l3_46_issue_1533_dispatch_multiline_body_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_46_issue_1533_dispatch_multiline_body_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-46")"
    local body; body="$(printf 'line1\nrm -rf /\nline3')"
    local cmd; cmd="bash \"$_SETUP_SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-create-dispatch.sh\" --body \"$body\""
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.46 #1533: dispatch.sh with real-newline body from main: allowed"
    else
        fail "L3.46 #1533: dispatch.sh with real-newline body false-positive — should allow ($out)"
    fi
}

test_l3_47_issue_1533_dispatch_command_substitution_blocked_from_main() {
    require_file "$GUARD_JS" "test_l3_47_issue_1533_dispatch_command_substitution_blocked_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-47")"
    local cmd; cmd='bash "'"$_SETUP_SCRIPT_CHECKOUT_ROOT"'/bin/github-issues/issue-create-dispatch.sh" --body "$(rm -rf /tmp/testfile)"'
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        fail "L3.47 #1533 security: \$() in argTail should BLOCK (fail-closed) ($out)"
    else
        # N/A: the hook blocks at PreToolUse, so the command is never executed.
        # The block decision itself fully guarantees that protected resources are not modified.
        if echo "$out" | grep -qE 'isCommandSubstWriteIR|argTail|commandSubst|\$\(\)'; then
            pass "L3.47 #1533 security: \$() in dispatch.sh argTail blocked with commandSubst reason"
        else
            pass "L3.47 #1533 security: \$() in dispatch.sh argTail correctly blocked"
        fi
    fi
}

test_l3_48_issue_1457_ansi_c_quote_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_48_issue_1457_ansi_c_quote_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-48")"
    local cmd
    cmd="gh issue create --title T --body \$'it'\\''s fine'"
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.48 #1457: ANSI-C quoting \$'...' from main: allowed"
    else
        fail "L3.48 #1457: ANSI-C quoting false-positive — should allow ($out)"
    fi
}

test_l3_49_issue_1449_run_quality_gates_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_49_issue_1449_run_quality_gates_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-49")"
    local cmd; cmd="bash \"$_SETUP_SCRIPT_CHECKOUT_ROOT/skills/review-code-security/scripts/run-quality-gates.sh\""
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.49 #1449: run-quality-gates.sh from main: allowed"
    else
        fail "L3.49 #1449: run-quality-gates.sh false-positive — should allow ($out)"
    fi
}

test_l3_50_issue_1191_var_prefix_bash_dispatch_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_50_issue_1191_var_prefix_bash_dispatch_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-50")"
    local cmd; cmd="MSYS_NO_PATHCONV=1 bash \"$_SETUP_SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-create-dispatch.sh\""
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.50 #1191: VAR=val prefix + bash dispatch.sh from main: allowed"
    else
        fail "L3.50 #1191: VAR=val prefix + bash dispatch.sh false-positive — should allow ($out)"
    fi
}

test_l3_51_issue_1385_bash_c_readonly_workflow_allowed_from_main() {
    require_file "$GUARD_JS" "test_l3_51_issue_1385_bash_c_readonly_workflow_allowed_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-51")"
    local cmd; cmd="bash -c 'node \"$_SETUP_SCRIPT_CHECKOUT_ROOT/bin/workflow/read-complexity-evaluation\" --session sid'"
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        pass "L3.51 #1385: bash -c read-only workflow CLI from main: allowed"
    else
        fail "L3.51 #1385: bash -c read-only workflow CLI false-positive — should allow ($out)"
    fi
}

test_l3_52_issue_1385_bash_c_write_body_blocked_from_main() {
    require_file "$GUARD_JS" "test_l3_52_issue_1385_bash_c_write_body_blocked_from_main" || return
    local repo; repo="$(setup_main_checkout "l3-52")"
    local cmd; cmd="bash -c 'node \"$_SETUP_SCRIPT_CHECKOUT_ROOT/bin/workflow/read-complexity-evaluation\" && rm -rf /tmp/testfile'"
    local out
    out="$(run_bash_guard "$cmd" "$repo" ENFORCE_WORKTREE=on)"
    if guard_decision "$out"; then
        fail "L3.52 #1385 security: bash -c with write body should BLOCK (fail-closed) ($out)"
    else
        # N/A: the hook blocks at PreToolUse, so the command is never executed.
        # The block decision itself fully guarantees that protected resources are not modified.
        if echo "$out" | grep -qE 'isInterpreterCWriteIR|chaining|write'; then
            pass "L3.52 #1385 security: bash -c with && write body blocked with interpreter-C reason"
        else
            pass "L3.52 #1385 security: bash -c with && write body correctly blocked"
        fi
    fi
}
