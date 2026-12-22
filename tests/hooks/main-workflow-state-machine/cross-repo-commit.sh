# shellcheck shell=bash
# Case group: Section 2 — Cross-Repo Commit.
# Sourced by main-workflow-state-machine.sh; relies on helpers from common.sh.

# The section is split into functions so the dispatcher can wrap each cross-repo assertion
# in its own case; call them in file order.

# shellcheck source=tests/lib/glossary-check-record.sh
. "$DOTFILES_DIR/tests/lib/glossary-check-record.sh"

run_cross_repo_commit_tests() {
    # ---------------------------------------------------------------------------
    # Section 2: Cross-Repo Commit
    # ---------------------------------------------------------------------------
    echo ""
    echo "=== Section 2: Cross-Repo Commit ==="

    REPO_A=$(setup_repo)
    REPO_B=$(setup_repo)
    REPO_C=$(setup_repo)

    # #1633: a commit is checked once the WF has begun AND its target is in the WF target
    # repo set (the state's session-start cwd plus intent worktrees). Fixtures without a cwd
    # leave the set unknown, so the gate is applied to them.

    # L2-a: cwd=repoB + detail=pending, git -C repoA from repoB → approve
    # (repoA is outside the WF target repo set: the one approve-by-scope case in this section).
    SID_2A="l2a-$(printf '%04x%04x' $RANDOM $RANDOM)"
    L2A_CWD="$REPO_B"
    command -v cygpath >/dev/null 2>&1 && L2A_CWD="$(cygpath -m "$REPO_B")"
    write_state "$SID_2A" "$(session_state_json "$SID_2A" --step detail=pending --cwd "$L2A_CWD")"
    L2A_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2A\"}"
    L2A_RESULT=$(echo "$L2A_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    if echo "$L2A_RESULT" | grep -q '"approve"'; then
        pass "L2-a. cwd=repoB + detail=pending, git -C repoA → approve (outside the WF target repo set)"
    else
        fail "L2-a. cwd=repoB + detail=pending, git -C repoA — expected approve, got: $L2A_RESULT"
    fi

    # L2-b: repoA write_tests=pending, git -C repoA from repoB → block (mentions write_tests)
    SID_2B="l2b-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2B" "$(session_state_json "$SID_2B" --step write_tests=pending)"
    L2B_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2B\"}"
    # Inline call: CLAUDE_PROJECT_DIR=REPO_B, no cwd → the target set is unknown → checked.
    # The checkout attach to REPO_A is kept as a guard that it no longer decides the bypass.
    session_repo_fixture_attach "$ARMED_GATE_CHECKOUT" "$REPO_A" || return 1
    L2B_RESULT=$(echo "$L2B_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        AGENTS_MAIN_ROOT="$REPO_A" env -u CLAUDE_CODE_SESSION_ID node "$ARMED_GATE_HOOK" 2>/dev/null || true)
    mwsm_assert_blocked_steps "L2-b. repoA write_tests=pending, git -C repoA → block (write_tests)" \
        write_tests "$L2B_RESULT"
}

run_cross_repo_l2c() {
    # L2-c: repoA docs-only staged, git -C repoA → docs-only message (user_verification needed)
    SID_2C="l2c-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2C" "$(session_state_json "$SID_2C" --step user_verification=pending --omit cleanup)"
    mkdir -p "$REPO_A/docs"
    echo "change" > "$REPO_A/docs/todo.md"
    git -C "$REPO_A" add docs/todo.md
    glossary_check_record "$SID_2C" "$REPO_A"  # #2529
    L2C_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2C\"}"
    session_repo_fixture_attach "$ARMED_GATE_CHECKOUT" "$REPO_A" || return 1
    L2C_RESULT=$(echo "$L2C_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        AGENTS_MAIN_ROOT="$REPO_A" env -u CLAUDE_CODE_SESSION_ID node "$ARMED_GATE_HOOK" 2>/dev/null || true)
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" clean -fdq 2>/dev/null || true
    mwsm_assert_eq "L2-c. docs-only staged cross-repo → block with docs-only message" \
        yes "$(mwsm_yes_if mwsm_is_docs_only_block "$L2C_RESULT")"
    mwsm_assert_blocked_steps "L2-c(reason). docs-only staged cross-repo → only user_verification" \
        user_verification "$L2C_RESULT"
}

run_cross_repo_l2c2() {
    # L2-c2: root README.md only staged → docs-only short-circuit
    SID_2C2="l2c2-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2C2" "$(ALL_PENDING_JSON "$SID_2C2")"
    echo "readme change" > "$REPO_A/README.md"
    git -C "$REPO_A" add README.md
    glossary_check_record "$SID_2C2" "$REPO_A"  # #2529
    L2C2_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2C2\"}"
    L2C2_RESULT=$(run_gate "$REPO_A" "$L2C2_JSON")
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" checkout -- README.md 2>/dev/null || true
    mwsm_assert_eq "L2-c2. root README.md only staged → docs-only short-circuit" \
        yes "$(mwsm_yes_if mwsm_is_docs_only_block "$L2C2_RESULT")"
}

run_cross_repo_l2c3() {
    # L2-c3: docs/todo.md + README.md mixed staged → docs-only short-circuit
    SID_2C3="l2c3-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2C3" "$(ALL_PENDING_JSON "$SID_2C3")"
    mkdir -p "$REPO_A/docs"
    echo "todo change" > "$REPO_A/docs/todo.md"
    echo "readme change" > "$REPO_A/README.md"
    git -C "$REPO_A" add docs/todo.md README.md
    glossary_check_record "$SID_2C3" "$REPO_A"  # #2529
    L2C3_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2C3\"}"
    L2C3_RESULT=$(run_gate "$REPO_A" "$L2C3_JSON")
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" clean -fdq 2>/dev/null || true
    git -C "$REPO_A" checkout -- README.md 2>/dev/null || true
    mwsm_assert_eq "L2-c3. docs/todo.md + README.md mixed staged → docs-only short-circuit" \
        yes "$(mwsm_yes_if mwsm_is_docs_only_block "$L2C3_RESULT")"
}

run_cross_repo_rest_tests() {
    # L2-c4: root CLAUDE.md only staged → full gate (behavior code)
    SID_2C4="l2c4-$(printf '%04x%04x' $RANDOM $RANDOM)"
    # Only outline is pending: the docs-only short-circuit would approve, so the block proves the full gate.
    write_state "$SID_2C4" "$(session_state_json "$SID_2C4" --step outline=pending)"
    echo "# claude config" > "$REPO_A/CLAUDE.md"
    git -C "$REPO_A" add CLAUDE.md
    glossary_check_record "$SID_2C4" "$REPO_A"  # #2529
    L2C4_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2C4\"}"
    L2C4_RESULT=$(run_gate "$REPO_A" "$L2C4_JSON")
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    rm -f "$REPO_A/CLAUDE.md"
    mwsm_assert_blocked_steps "L2-c4. root CLAUDE.md only staged → full gate (behavior code)" \
        outline "$L2C4_RESULT"

    # L2-c5: subdirectory README.md staged → full gate (root-only allowlist)
    SID_2C5="l2c5-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2C5" "$(session_state_json "$SID_2C5" --step outline=pending)"
    mkdir -p "$REPO_A/subproject"
    echo "sub readme" > "$REPO_A/subproject/README.md"
    git -C "$REPO_A" add subproject/README.md
    glossary_check_record "$SID_2C5" "$REPO_A"  # #2529
    L2C5_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2C5\"}"
    L2C5_RESULT=$(run_gate "$REPO_A" "$L2C5_JSON")
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    rm -rf "$REPO_A/subproject"
    mwsm_assert_blocked_steps "L2-c5. subdirectory README.md staged → full gate (root-only allowlist)" \
        outline "$L2C5_RESULT"

    # L2-d: repoA tests/ staged, write_tests=pending → approve (evidence-based override)
    SID_2D="l2d-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2D" "$(session_state_json "$SID_2D" --step write_tests=pending --step review_tests=pending --step cleanup=skipped)"
    mkdir -p "$REPO_A/tests"
    echo "test" > "$REPO_A/tests/test-case.sh"
    git -C "$REPO_A" add tests/test-case.sh
    glossary_check_record "$SID_2D" "$REPO_A"  # #2529
    L2D_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2D\"}"
    L2D_RESULT=$(echo "$L2D_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" clean -fdq 2>/dev/null || true
    if echo "$L2D_RESULT" | grep -q '"approve"'; then
        pass "L2-d. tests/ staged cross-repo, write_tests=pending → approve (evidence override)"
    else
        fail "L2-d. tests/ staged cross-repo — expected approve, got: $L2D_RESULT"
    fi

    # L2-e: CLAUDE_PROJECT_DIR=third-repo, git -C repoA → state still resolved from WORKFLOW_DIR
    SID_2E="l2e-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2E" "$(ALL_COMPLETE_JSON "$SID_2E")"
    glossary_check_record "$SID_2E" "$REPO_A"  # #2529
    L2E_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2E\"}"
    expect_approve_gate "L2-e. CLAUDE_PROJECT_DIR=third-repo, -C repoA → state from WORKFLOW_DIR" \
        "$REPO_C" "$L2E_JSON"

    # L2-f: git -C /nonexistent, WF begun (cwd unknown → fail-closed) → block
    SID_2F="l2f-$(printf '%04x%04x' $RANDOM $RANDOM)"
    NONEXISTENT="$TMPDIR_BASE/nonexistent-l2f-$$"
    write_state "$SID_2F" "$(session_state_json "$SID_2F" --step outline=pending)"
    L2F_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $NONEXISTENT commit -m test\"},\"session_id\":\"$SID_2F\"}"
    L2F_RESULT=$(echo "$L2F_JSON" | CLAUDE_PROJECT_DIR="$REPO_A" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    mwsm_assert_blocked_steps "L2-f. git -C /nonexistent, begun (cwd unknown) → block (fail-closed)" \
        outline "$L2F_RESULT"

    # L2-f2: git -C /nonexistent with no state → WF not begun → approve (#1633)
    SID_2F2="l2f2-$(printf '%04x%04x' $RANDOM $RANDOM)"
    L2F2_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $NONEXISTENT commit -m test\"},\"session_id\":\"$SID_2F2\"}"
    L2F2_RESULT=$(echo "$L2F2_JSON" | CLAUDE_PROJECT_DIR="$REPO_A" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    if echo "$L2F2_RESULT" | grep -q '"approve"'; then
        pass "L2-f2. git -C /nonexistent, no state → WF not begun → approve (#1633)"
    else
        fail "L2-f2. git -C /nonexistent no state — expected approve, got: $L2F2_RESULT"
    fi

    # L2-g(DQ): double-quoted -C argument correctly resolved
    REPO_DQ=$(setup_repo)
    SID_2G_DQ="l2g-dq-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2G_DQ" "$(ALL_COMPLETE_JSON "$SID_2G_DQ")"
    glossary_check_record "$SID_2G_DQ" "$REPO_DQ"  # #2529
    L2G_DQ_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C \\\"$REPO_DQ\\\" commit -m test\"},\"session_id\":\"$SID_2G_DQ\"}"
    expect_approve_gate 'L2-g(DQ). git -C "path" commit → resolved and approved' "$REPO_B" "$L2G_DQ_JSON"

    # L2-g(SQ): single-quoted -C argument correctly resolved
    REPO_SQ=$(setup_repo)
    SID_2G_SQ="l2g-sq-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2G_SQ" "$(ALL_COMPLETE_JSON "$SID_2G_SQ")"
    glossary_check_record "$SID_2G_SQ" "$REPO_SQ"  # #2529
    L2G_SQ_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C '$REPO_SQ' commit -m test\"},\"session_id\":\"$SID_2G_SQ\"}"
    expect_approve_gate "L2-g(SQ). git -C 'path' commit → resolved and approved" "$REPO_B" "$L2G_SQ_JSON"

    # L2-h: test/ (single t, not tests/) staged with write_tests=pending → approve (evidence override)
    SID_2H="l2h-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2H" "$(session_state_json "$SID_2H" --step write_tests=pending --step review_tests=pending --step cleanup=skipped)"
    mkdir -p "$REPO_A/test"
    echo "unit test" > "$REPO_A/test/unit.sh"
    git -C "$REPO_A" add test/unit.sh
    glossary_check_record "$SID_2H" "$REPO_A"  # #2529
    L2H_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2H\"}"
    L2H_RESULT=$(echo "$L2H_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" clean -fdq 2>/dev/null || true
    if echo "$L2H_RESULT" | grep -q '"approve"'; then
        pass "L2-h. test/ (single t) staged, write_tests=pending → approve (evidence override)"
    else
        fail "L2-h. test/ staged cross-repo — expected approve, got: $L2H_RESULT"
    fi

    # L2-i: root-level *.md staged with docs=pending → approve (hasStagedDocChanges *.md match)
    SID_2I="l2i-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2I" "$(session_state_json "$SID_2I" --step docs=pending --step cleanup=skipped)"
    echo "changelog" > "$REPO_A/CHANGES.md"
    git -C "$REPO_A" add CHANGES.md
    glossary_check_record "$SID_2I" "$REPO_A"  # #2529
    L2I_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_A commit -m test\"},\"session_id\":\"$SID_2I\"}"
    L2I_RESULT=$(echo "$L2I_JSON" | CLAUDE_PROJECT_DIR="$REPO_B" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    git -C "$REPO_A" reset HEAD -- . 2>/dev/null || true
    git -C "$REPO_A" clean -fdq 2>/dev/null || true
    if echo "$L2I_RESULT" | grep -q '"approve"'; then
        pass "L2-i. root-level *.md staged, docs=pending → approve (hasStagedDocChanges *.md match)"
    else
        fail "L2-i. root-level *.md cross-repo — expected approve, got: $L2I_RESULT"
    fi

    # L2-j(security): path traversal in git -C (../ sequences) → block gracefully, no crash
    # git diff fails on non-repo traversal path → evidence checks return false → state-based block
    SID_2J="l2j-$(printf '%04x%04x' $RANDOM $RANDOM)"
    write_state "$SID_2J" "$(session_state_json "$SID_2J" --step write_tests=pending)"
    L2J_TRAVERSAL="$TMPDIR_BASE/sub/../../nonexistent-l2j-$$"
    L2J_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $L2J_TRAVERSAL commit -m test\"},\"session_id\":\"$SID_2J\"}"
    L2J_RESULT=$(echo "$L2J_JSON" | CLAUDE_PROJECT_DIR="$REPO_A" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
    mwsm_assert_blocked_steps "L2-j(security). path traversal in git -C → block (git fails gracefully, state check succeeds)" \
        write_tests "$L2J_RESULT"

    # L2-k / L2-l: docs/ symlink/junction → external git repo, evidence detection
    REPO_2K_SRC=$(setup_repo)
    REPO_2K_EXT=$(setup_repo)
    mkdir -p "$REPO_2K_EXT/docs"
    # Since #1633 these sessions have no cwd (target set unknown), so the gate stays armed and the
    # docs evidence check really runs. Git Bash `ln -s` silently COPIES the directory,
    # so prove the link shares content; fall back to an NTFS junction, else skip.
    JUNCTION_OK=0
    ln -sfn "$REPO_2K_EXT/docs" "$REPO_2K_SRC/docs" 2>/dev/null || true
    if l2k_link_shares; then
        JUNCTION_OK=1
    elif command -v cygpath >/dev/null 2>&1 && command -v cmd >/dev/null 2>&1; then
        rm -rf "$REPO_2K_SRC/docs"
        # MSYS path conversion would mangle the /J switch into a path.
        MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' cmd /c mklink /J \
            "$(cygpath -w "$REPO_2K_SRC/docs")" "$(cygpath -w "$REPO_2K_EXT/docs")" >/dev/null 2>&1 || true
        if l2k_link_shares; then JUNCTION_OK=1; fi  # a failing last command would end the suite (set -e)
    fi
}

run_cross_repo_l2k() {
    if [ "$JUNCTION_OK" = "1" ]; then
        # L2-k: docs staged in junction target → approve
        SID_2K="l2k-$(printf '%04x%04x' $RANDOM $RANDOM)"
        write_state "$SID_2K" "$(session_state_json "$SID_2K" --step docs=pending --step cleanup=skipped)"
        echo "change" > "$REPO_2K_EXT/docs/todo.md"
        git -C "$REPO_2K_EXT" add docs/todo.md
        glossary_check_record "$SID_2K" "$REPO_2K_EXT"  # #2529
        L2K_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_2K_SRC commit -m test\"},\"session_id\":\"$SID_2K\"}"
        L2K_RESULT=$(echo "$L2K_JSON" | CLAUDE_PROJECT_DIR="$REPO_2K_SRC" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
            env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
        git -C "$REPO_2K_EXT" reset HEAD -- . 2>/dev/null || true
        git -C "$REPO_2K_EXT" clean -fdq 2>/dev/null || true
        if printf '%s' "$L2K_RESULT" | grep -Fq -- '"approve"'; then
            pass "L2-k. docs/ symlink/junction → external git repo, docs staged there → approve"
        else
            fail "L2-k. docs/ symlink/junction → external git repo, docs staged there → approve — expected output to contain \"approve\", got: $L2K_RESULT"
        fi
    else
        skip "L2-k (no content-sharing symlink or junction: ln copied the dir and mklink /J unavailable)"
    fi
}

run_cross_repo_l2l() {
    if [ "$JUNCTION_OK" = "1" ]; then
        # L2-l: junction exists but no docs staged anywhere → block
        SID_2L="l2l-$(printf '%04x%04x' $RANDOM $RANDOM)"
        write_state "$SID_2L" "$(session_state_json "$SID_2L" --step docs=pending)"
        L2L_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git -C $REPO_2K_SRC commit -m test\"},\"session_id\":\"$SID_2L\"}"
        L2L_RESULT=$(echo "$L2L_JSON" | CLAUDE_PROJECT_DIR="$REPO_2K_SRC" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
            env -u CLAUDE_CODE_SESSION_ID node "$GATE_HOOK" 2>/dev/null || true)
        mwsm_assert_blocked_steps "L2-l. docs/ symlink/junction, no staged docs → block" docs "$L2L_RESULT"

        rm -rf "$REPO_2K_SRC/docs"
    else
        skip "L2-l (no content-sharing symlink or junction: ln copied the dir and mklink /J unavailable)"
    fi
}

# l2k_link_shares — true only when REPO_2K_SRC/docs is a live view of REPO_2K_EXT/docs.
l2k_link_shares() {
    local probe="l2k-probe-$$" rc=1
    : > "$REPO_2K_EXT/docs/$probe"
    [ -e "$REPO_2K_SRC/docs/$probe" ] && rc=0
    rm -f "$REPO_2K_EXT/docs/$probe"
    return "$rc"
}
