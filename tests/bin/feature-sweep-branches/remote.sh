#!/bin/bash
# tests/bin/feature-sweep-branches/remote.sh
# Remote-branch sweep tests: merged-remote delete, non-GitHub remote, delete failure,
# unresolved repo identity, and the single shared delete path.
# Tests: T5, T6, T9
#
# Sourced helpers come from _lib.sh. Runnable standalone:
#   bash tests/bin/feature-sweep-branches/remote.sh

# isolation (#2512): harness before _lib.sh so _lib's pass/fail/run_with_timeout override harness's.
. "$(dirname "${BASH_SOURCE[0]}")/../../lib/harness.sh"
# shellcheck source=_lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_lib.sh"
# Always pin under _lib.sh's TMPDIR_BASE (its EXIT trap removes it); never keep an inherited value.
harness_isolate "$TMPDIR_BASE/isolation"

# ─────────────────────────────────────────────────────────────────────────────
# T5 — remote-only branch; stub gh api -X DELETE exits 0; stub gh pr list
#      returns merged=true → remote_deleted=1 in --ci-mode JSON
# ─────────────────────────────────────────────────────────────────────────────

T5_remote_branch_deleted_when_merged() {
    local repo="$TMPDIR_BASE/t5-repo"
    local stubdir="$TMPDIR_BASE/t5-stub"
    local stale_epoch="1577836800"  # 2020-01-01 00:00:00 UTC
    init_repo "$repo"
    make_stub_checkout "$stubdir"

    # Create a fake remote repo and add it as origin
    local remote="$TMPDIR_BASE/t5-remote"
    init_repo "$remote"
    (cd "$repo" && git remote add origin "$remote")

    # Push a branch to the remote to simulate a remote-only branch
    make_branch_with_date "$repo" "feature/remote-t5" "$stale_epoch"
    (cd "$repo" && git push -q origin "feature/remote-t5" && git branch -D "feature/remote-t5")

    if [ ! -x "$SWEEP" ]; then
        fail "T5 remote_branch_deleted_when_merged: $SWEEP not found / not executable"
        return
    fi

    # Stub gh: pr list returns merged state; api DELETE succeeds
    local ghstubdir="$TMPDIR_BASE/t5-gh"
    mkdir -p "$ghstubdir"
    cat > "$ghstubdir/gh" <<'GHSTUB'
#!/bin/bash
# T5 stub gh: pr list → merged (returns "true" for --jq 'length > 0'); api DELETE → success
case "$*" in
    *"pr list"*|*"pr view"*)
        echo "true"
        exit 0
        ;;
    *"api"*"-X DELETE"*|*"api"*"DELETE"*)
        exit 0
        ;;
    *"repo view"*)
        echo '{"owner":{"login":"testowner"},"name":"testrepo"}'
        exit 0
        ;;
    *)
        echo "[]"
        exit 0
        ;;
esac
GHSTUB
    chmod +x "$ghstubdir/gh"

    local out exit_code
    out="$(cd "$repo" && PATH="$ghstubdir:$PATH" \
        run_with_timeout bash "$stubdir/bin/sweep-branches.sh" --apply --ci-mode 2>&1)"
    exit_code=$?

    if [ "$exit_code" -ne 0 ]; then
        fail "T5 remote_branch_deleted_when_merged: exit=$exit_code, out=$out"
        return
    fi

    local remote_del
    remote_del="$(ci_field "$out" remote_deleted)"

    if [ "${remote_del:-0}" -ge 1 ] 2>/dev/null; then
        pass "T5 remote_branch_deleted_when_merged (remote_deleted>=1)"
    else
        fail "T5 remote_branch_deleted_when_merged: remote_deleted=${remote_del:-?}, out=$out"
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# T6 — no origin or git@gitlab.com origin → exit 0,
#      remote_deleted=0, local_deleted=0
# Note: T6 does NOT stub is-github-dotcom-remote; uses natural repo with
#       non-GitHub remote so the guard returns non-zero.
# ─────────────────────────────────────────────────────────────────────────────

T6_non_github_remote_exits_zero_no_deletes() {
    local repo="$TMPDIR_BASE/t6-repo"
    local stubdir="$TMPDIR_BASE/t6-stub"
    local stale_epoch="1577836800"  # 2020-01-01 00:00:00 UTC
    init_repo "$repo"

    # Create a stub checkout where is-github-dotcom-remote exits 1
    # (non-GitHub remote) — do NOT stub it as exits 0
    copy_sweep_into "$stubdir"
    mkdir -p "$stubdir/bin"
    cat > "$stubdir/bin/is-github-dotcom-remote" <<'STUB'
#!/bin/bash
exit 1
STUB
    chmod +x "$stubdir/bin/is-github-dotcom-remote"

    # Add a gitlab-style remote to simulate non-GitHub origin
    (cd "$repo" && git remote add origin "git@gitlab.com:user/repo.git" 2>/dev/null || true)

    make_branch_with_date "$repo" "feature/gitlab-t6" "$stale_epoch"

    if [ ! -x "$SWEEP" ]; then
        fail "T6 non_github_remote_exits_zero_no_deletes: $SWEEP not found / not executable"
        return
    fi

    local out exit_code
    out="$(cd "$repo" && run_with_timeout bash "$stubdir/bin/sweep-branches.sh" --apply --ci-mode 2>&1)"
    exit_code=$?

    if [ "$exit_code" -ne 0 ]; then
        fail "T6 non_github_remote_exits_zero_no_deletes: exit=$exit_code (expected 0), out=$out"
        return
    fi

    local remote_del local_del
    remote_del="$(ci_field "$out" remote_deleted)"
    local_del="$(ci_field "$out" local_deleted)"

    if [ "${remote_del:-0}" = "0" ] && [ "${local_del:-0}" = "0" ]; then
        pass "T6 non_github_remote_exits_zero_no_deletes (exit=0, remote_deleted=0, local_deleted=0)"
    else
        fail "T6 non_github_remote_exits_zero_no_deletes: remote_deleted=${remote_del:-?} local_deleted=${local_del:-?}, out=$out"
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# T9 — stub gh api -X DELETE exits 1 → exit 0 (non-fatal),
#      remote_delete_failed=1 in JSON
# ─────────────────────────────────────────────────────────────────────────────

T9_remote_delete_failure_non_fatal() {
    local repo="$TMPDIR_BASE/t9-repo"
    local stubdir="$TMPDIR_BASE/t9-stub"
    local stale_epoch="1577836800"  # 2020-01-01 00:00:00 UTC
    init_repo "$repo"
    make_stub_checkout "$stubdir"

    # Create a fake remote and push a branch
    local remote="$TMPDIR_BASE/t9-remote"
    init_repo "$remote"
    (cd "$repo" && git remote add origin "$remote")
    make_branch_with_date "$repo" "feature/remote-t9" "$stale_epoch"
    (cd "$repo" && git push -q origin "feature/remote-t9" && git branch -D "feature/remote-t9")

    if [ ! -x "$SWEEP" ]; then
        fail "T9 remote_delete_failure_non_fatal: $SWEEP not found / not executable"
        return
    fi

    # Stub gh: pr list returns merged; api DELETE fails
    local ghstubdir="$TMPDIR_BASE/t9-gh"
    mkdir -p "$ghstubdir"
    cat > "$ghstubdir/gh" <<'GHSTUB'
#!/bin/bash
# T9 stub gh: pr list → merged (returns "true" for --jq 'length > 0'); api DELETE → failure
case "$*" in
    *"pr list"*|*"pr view"*)
        echo "true"
        exit 0
        ;;
    *"api"*"-X DELETE"*|*"api"*"DELETE"*)
        echo "error: could not delete ref" >&2
        exit 1
        ;;
    *"repo view"*)
        echo '{"owner":{"login":"testowner"},"name":"testrepo"}'
        exit 0
        ;;
    *)
        echo "[]"
        exit 0
        ;;
esac
GHSTUB
    chmod +x "$ghstubdir/gh"

    local out exit_code
    out="$(cd "$repo" && PATH="$ghstubdir:$PATH" \
        run_with_timeout bash "$stubdir/bin/sweep-branches.sh" --apply --ci-mode 2>&1)"
    exit_code=$?

    if [ "$exit_code" -ne 0 ]; then
        fail "T9 remote_delete_failure_non_fatal: exit=$exit_code (expected 0), out=$out"
        return
    fi

    local failed
    failed="$(ci_field "$out" remote_delete_failed)"

    if [ "${failed:-0}" -ge 1 ] 2>/dev/null; then
        pass "T9 remote_delete_failure_non_fatal (exit=0, remote_delete_failed>=1)"
    else
        fail "T9 remote_delete_failure_non_fatal: remote_delete_failed=${failed:-?}, out=$out"
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# T10 — stub gh repo view exits 1 (repo identity unresolved) → exit 0,
#       remote_delete_failed>=1, remote_deleted=0, errors carries remote:<branch>, no DELETE
# ─────────────────────────────────────────────────────────────────────────────

T10_repo_unresolved_counts_as_failed() {
    local repo="$TMPDIR_BASE/t10-repo"
    local stubdir="$TMPDIR_BASE/t10-stub"
    local stale_epoch="1577836800"  # 2020-01-01 00:00:00 UTC
    local branch="feature/remote-t10"
    init_repo "$repo"
    make_stub_checkout "$stubdir"

    local remote="$TMPDIR_BASE/t10-remote"
    init_repo "$remote"
    (cd "$repo" && git remote add origin "$remote")
    make_branch_with_date "$repo" "$branch" "$stale_epoch"
    (cd "$repo" && git push -q origin "$branch" && git branch -D "$branch")

    # Stub gh: pr list → merged; repo view → failure; any DELETE is logged.
    local ghstubdir="$TMPDIR_BASE/t10-gh"
    local deletelog="$TMPDIR_BASE/t10-delete.log"
    mkdir -p "$ghstubdir"
    : > "$deletelog"
    cat > "$ghstubdir/gh" <<'GHSTUB'
#!/bin/bash
case "$*" in
    *"pr list"*|*"pr view"*)
        echo "true"
        exit 0
        ;;
    *"repo view"*)
        echo "could not resolve repo" >&2
        exit 1
        ;;
    *"DELETE"*)
        printf '%s\n' "$*" >> "$T10_DELETE_LOG"
        exit 0
        ;;
    *)
        echo "[]"
        exit 0
        ;;
esac
GHSTUB
    chmod +x "$ghstubdir/gh"

    local out exit_code
    out="$(cd "$repo" && T10_DELETE_LOG="$deletelog" PATH="$ghstubdir:$PATH" \
        run_with_timeout bash "$stubdir/bin/sweep-branches.sh" --apply --ci-mode 2>&1)"
    exit_code=$?

    if [ "$exit_code" -ne 0 ]; then
        fail "T10 repo_unresolved_counts_as_failed: exit=$exit_code (expected 0), out=$out"
        return
    fi

    local failed deleted errs
    failed="$(ci_field "$out" remote_delete_failed)"
    deleted="$(ci_field "$out" remote_deleted)"
    errs="$(ci_field "$out" errors)"

    if [ "${failed:-0}" -ge 1 ] 2>/dev/null && [ "${deleted:-x}" = "0" ] \
        && [[ "$errs" == *"remote:$branch"* ]] && [ ! -s "$deletelog" ]; then
        pass "T10 repo_unresolved_counts_as_failed (remote_delete_failed>=1, remote_deleted=0, errors has remote:, no DELETE)"
    else
        fail "T10 repo_unresolved_counts_as_failed: failed=${failed:-?} deleted=${deleted:-?} errors=[${errs}] deletes=[$(cat "$deletelog")], out=$out"
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# T11 — one delete path (#1669 D2): delete-passes.sh deletes through the shared
#       remote_ref_delete primitive and carries no gh api DELETE of its own
# ─────────────────────────────────────────────────────────────────────────────

T11_remote_pass_uses_shared_primitive() {
    local passes="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/sweep-branches/delete-passes.sh"
    local code own
    if [ ! -f "$passes" ]; then
        fail "T11 remote_pass_uses_shared_primitive: missing $passes"
        return
    fi
    code="$(grep -vE '^[[:space:]]*#' "$passes")"
    own="$(printf '%s\n' "$code" | grep -cE 'git/refs/heads|(-X|--method)[ =]?DELETE' || true)"
    if printf '%s\n' "$code" | grep -qE '(^|[^_[:alnum:]])remote_ref_delete([^_[:alnum:]]|$)' && [ "${own:-0}" = "0" ]; then
        pass "T11 remote_pass_uses_shared_primitive (calls remote_ref_delete, no own DELETE)"
    else
        fail "T11 remote_pass_uses_shared_primitive: remote_ref_delete call missing or own DELETE lines=$own"
    fi
}

# ─────────────────────────────────────────────────────────────────────────────
# Run all tests in this group
# ─────────────────────────────────────────────────────────────────────────────

T5_remote_branch_deleted_when_merged
T6_non_github_remote_exits_zero_no_deletes
T9_remote_delete_failure_non_fatal
T10_repo_unresolved_counts_as_failed
T11_remote_pass_uses_shared_primitive

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
