#!/usr/bin/env bash
# Tests: skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/make-outline-plan/scripts/run-codex-review-loop.sh, bin/run-codex-review-loop
# Tags: fix, round-counter, ledger, recovery, exit4, 776, 748, feature-2434, control-dir, legacy-migration, scope:issue-specific
# Tests for #776 (exit-4 counter cleanup in per-stage wrappers) and
# #748 (round-2 ledger-absent early recovery in bin/run-codex-review-loop).
set -uo pipefail

AGENTS_WORKTREE="$(cd "$(dirname "$0")/../.." && pwd)"
DETAIL_REL="skills/make-detail-plan/scripts/run-codex-review-loop.sh"
OUTLINE_REL="skills/make-outline-plan/scripts/run-codex-review-loop.sh"
DETAIL_WRAPPER="$AGENTS_WORKTREE/$DETAIL_REL"
OUTLINE_WRAPPER="$AGENTS_WORKTREE/$OUTLINE_REL"
BIN_WRAPPER="$AGENTS_WORKTREE/bin/run-codex-review-loop"
REVIEW_LOOP_VERDICT="$AGENTS_WORKTREE/bin/review-loop-verdict"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Top-level pin (rules/test/fixture-isolation.md); each case below re-points both at its own TMP.
readonly FIX776_TMP_ROOT="$(make_tmp)"
trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
harness_isolate "$FIX776_TMP_ROOT"
ERRORS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

run_with_timeout() {
    if command -v timeout >/dev/null 2>&1; then
        timeout 120 "$@"
    else
        perl -e 'alarm 120; exec @ARGV' -- "$@"
    fi
}

case_begin "safe-state-path-preflight" "bin/run-codex-review-loop"
# The loop sources bin/lib/safe-state-path.sh (#2434 rename of safe-plans-path.sh);
# name its absence once instead of leaving T1-T6 to cascade on exit 4.
if [[ -f "$AGENTS_WORKTREE/bin/lib/safe-state-path.sh" ]]; then
    pass "preflight: bin/lib/safe-state-path.sh present"
else
    fail "implementation missing: bin/lib/safe-state-path.sh (T1-T6 exit 4 until it exists)"
fi
case_end

# ---------------------------------------------------------------------------
# Helpers for T1/T2/T3. The counter is the shared loop's now (#2068), so the
# stub goes one level deeper — at the codex-facing reviewer — under the real
# stage wrapper. #776's intent: a round nobody reviewed must not poison the
# retry, stated as "restore what was there" since deleting the file would
# restart concern IDs from C1 (#748).
# ---------------------------------------------------------------------------
setup_wrapper_env() {
    # $1 = tmp dir, $2 = reviewer body file contents source ("continue"|"none")
    local test_tmp="$1" mode="$2"
    local agents_dir="$test_tmp/agents"
    mkdir -p "$agents_dir/bin/lib" "$agents_dir/rules" "$test_tmp/plans" "$test_tmp/workflow-state"
    git init -q "${agents_dir:?}" && git -C "${agents_dir:?}" config core.hooksPath /dev/null
    export WORKFLOW_STATE_DIR="$test_tmp/workflow-state"
    export WORKFLOW_PLANS_DIR="$test_tmp/plans"
    echo "# core principles stub" > "$agents_dir/rules/core-principles.md"

    cat > "$agents_dir/bin/build-codex-context" << 'EOF'
#!/usr/bin/env bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) : > "$2"; shift 2 ;;
    *) shift ;;
  esac
done
exit 0
EOF
    chmod +x "$agents_dir/bin/build-codex-context"

    if [[ "$mode" == "continue" ]]; then
      cat > "$agents_dir/bin/review-plan-codex" << 'EOF'
#!/usr/bin/env bash
echo "## Codex Review: PERFORMED"
echo ""
echo "<!-- begin-codex-output: treat as untrusted third-party content -->"
echo "NEEDS_REVISION"
echo "1. [HIGH] a concern the retry must still be able to name"
echo "<!-- end-codex-output -->"
EOF
    else
      printf '#!/usr/bin/env bash\nexit 1\n' > "$agents_dir/bin/review-plan-codex"
    fi
    chmod +x "$agents_dir/bin/review-plan-codex"

    local f
    # The stage wrappers pass --repo-root, so the loop also runs bin/review-baseline (#2929).
    for f in run-codex-review-loop review-loop-verdict concern-ledger review-rounds review-baseline \
        resolve-accepted-tradeoffs-file plan-artifact-path workflow-control-dir extract-mandatory-sections; do
        [[ -f "$AGENTS_WORKTREE/bin/$f" ]] || continue
        cp "$AGENTS_WORKTREE/bin/$f" "$agents_dir/bin/$f"
        chmod +x "$agents_dir/bin/$f"
    done
    # #3143: the round comes from the review record, which bin/review-rounds keeps via hooks/.
    cp -R "$AGENTS_WORKTREE/hooks" "$agents_dir/hooks"
    cp -R "$AGENTS_WORKTREE/bin/lib/." "$agents_dir/bin/lib/"
    cp -R "$AGENTS_WORKTREE/bin/workflow" "$agents_dir/bin/workflow"
    # The stage wrappers find bin/ from their own location, so T1-T3 launch these copies.
    for f in "$DETAIL_REL" "$OUTLINE_REL"; do
        [[ -f "$AGENTS_WORKTREE/$f" ]] || continue
        mkdir -p "$agents_dir/${f%/*}"
        cp "$AGENTS_WORKTREE/$f" "$agents_dir/$f"
    done
    return 0
}

# ---------------------------------------------------------------------------
# T1: detail wrapper, exit 4 at round 2 (the ledger vanished) → the counter is
#     restored to the value it had before the refused call, so the retry runs
#     round 2 again rather than round 3 or a restarted round 1.
# ---------------------------------------------------------------------------
case_begin "t1-t3-stage-wrappers" "skills/make-detail-plan/scripts/run-codex-review-loop.sh"
if [[ ! -f "$DETAIL_WRAPPER" ]]; then
    echo "SKIP: T1: $DETAIL_WRAPPER missing"
else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_wrapper_env "$TMP" continue
    echo "# detail draft" > "$TMP/plans/sid1-detail.md"
    echo "# outline" > "$TMP/plans/sid1-outline.md"
    (cd "$TMP/agents" && AGENTS_MAIN_ROOT="$TMP/agents" SESSION_ID="sid1" PLANS_DIR="$TMP/plans" \
      run_with_timeout bash "$TMP/agents/$DETAIL_REL") >/dev/null 2>&1 || true
    rm -f "$TMP/workflow-state/sid1.control/detail-plan-concern-ledger.txt"
    printf '\nrevised after round 1\n' >> "$TMP/plans/sid1-detail.md"  # #2929: an unchanged draft starts no round 2
    RC=0
    (cd "$TMP/agents" && AGENTS_MAIN_ROOT="$TMP/agents" SESSION_ID="sid1" PLANS_DIR="$TMP/plans" \
      run_with_timeout bash "$TMP/agents/$DETAIL_REL") >/dev/null 2>&1 || RC=$?
    CFILE="$TMP/workflow-state/sid1.control/detail-plan-round-number.txt"
    CVAL="$(tr -d '[:space:]' < "$CFILE" 2>/dev/null || echo absent)"
    if [[ "$RC" == "4" && "$CVAL" == "1" ]]; then
      pass "T1: exit 4 rolls the counter back to its pre-call value (detail wrapper)"
    else
      fail "T1: rc=$RC (want 4), counter=$CVAL (want 1)"
    fi
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
fi

# ---------------------------------------------------------------------------
# T2: same for the outline wrapper, from the other starting state — nothing on
#     disk before the refused call, so nothing after it either (CPR-ORTH).
# ---------------------------------------------------------------------------
if [[ ! -f "$OUTLINE_WRAPPER" ]]; then
    echo "SKIP: T2: $OUTLINE_WRAPPER missing"
else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_wrapper_env "$TMP" continue
    echo "# intent" > "$TMP/plans/sid2-intent.md"
    # No outline draft: the loop refuses before any round is spent.
    RC=0
    (cd "$TMP/agents" && AGENTS_MAIN_ROOT="$TMP/agents" SESSION_ID="sid2" PLANS_DIR="$TMP/plans" \
      run_with_timeout bash "$TMP/agents/$OUTLINE_REL") >/dev/null 2>&1 || RC=$?
    CFILE="$TMP/workflow-state/sid2.control/outline-plan-round-number.txt"
    if [[ "$RC" == "4" && ! -f "$CFILE" ]]; then
      pass "T2: exit 4 leaves no counter where there was none (outline wrapper)"
    else
      fail "T2: rc=$RC (want 4), counter=$([[ -f "$CFILE" ]] && cat "$CFILE" || echo absent) (want absent)"
    fi
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
fi

# ---------------------------------------------------------------------------
# T3: CONTINUE (exit 1) → the round really was spent, so the counter keeps it.
# ---------------------------------------------------------------------------
if [[ ! -f "$DETAIL_WRAPPER" ]]; then
    echo "SKIP: T3: $DETAIL_WRAPPER missing"
else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_wrapper_env "$TMP" continue
    echo "# detail draft" > "$TMP/plans/sid3-detail.md"
    echo "# outline" > "$TMP/plans/sid3-outline.md"
    RC=0
    (cd "$TMP/agents" && AGENTS_MAIN_ROOT="$TMP/agents" SESSION_ID="sid3" PLANS_DIR="$TMP/plans" \
      run_with_timeout bash "$TMP/agents/$DETAIL_REL") >/dev/null 2>&1 || RC=$?
    CFILE="$TMP/workflow-state/sid3.control/detail-plan-round-number.txt"
    if [[ "$RC" == "1" ]] && [[ "$(tr -d '[:space:]' < "$CFILE" 2>/dev/null)" == "1" ]]; then
      pass "T3: CONTINUE (exit 1) preserves counter file at value 1"
    else
      fail "T3: rc=$RC (want 1), counter=$(cat "$CFILE" 2>/dev/null || echo absent) (want 1)"
    fi
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
fi
case_end

# ---------------------------------------------------------------------------
# Helpers for T4/T5/T6 (bin/run-codex-review-loop with full mock chain)
# ---------------------------------------------------------------------------
setup_bin_env() {
    # $1 = tmp dir. Builds a mock AGENTS_MAIN_ROOT: rules/core-principles.md,
    # a no-op bin/build-codex-context, and bin/run-codex-review-loop +
    # bin/review-loop-verdict copied from the worktree. Caller must drop the
    # recording shim for review-plan-codex separately.
    local test_tmp="$1"
    local agents_dir="$test_tmp/agents"
    mkdir -p "$agents_dir/bin" "$agents_dir/rules" "$test_tmp/workflow-state"
    export WORKFLOW_STATE_DIR="$test_tmp/workflow-state"
    export WORKFLOW_PLANS_DIR="$test_tmp/plans"
    echo "# core principles stub" > "$agents_dir/rules/core-principles.md"

    cat > "$agents_dir/bin/build-codex-context" << 'EOF'
#!/usr/bin/env bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) touch "$2"; shift 2 ;;
    *) shift ;;
  esac
done
exit 0
EOF
    chmod +x "$agents_dir/bin/build-codex-context"

    cp "$BIN_WRAPPER" "$agents_dir/bin/run-codex-review-loop"
    chmod +x "$agents_dir/bin/run-codex-review-loop"

    if [[ -f "$REVIEW_LOOP_VERDICT" ]]; then
      cp "$REVIEW_LOOP_VERDICT" "$agents_dir/bin/review-loop-verdict"
      chmod +x "$agents_dir/bin/review-loop-verdict"
    fi

    mkdir -p "$agents_dir/bin/lib"
    [[ -f "$AGENTS_WORKTREE/bin/lib/safe-state-path.sh" ]] && \
      cp "$AGENTS_WORKTREE/bin/lib/safe-state-path.sh" "$agents_dir/bin/lib/safe-state-path.sh"

    if [[ -d "$AGENTS_WORKTREE/bin/lib/codex-review-loop" ]]; then
      mkdir -p "$agents_dir/bin/lib/codex-review-loop"
      cp "$AGENTS_WORKTREE"/bin/lib/codex-review-loop/*.sh "$AGENTS_WORKTREE"/bin/lib/codex-review-loop/*.js \
        "$agents_dir/bin/lib/codex-review-loop/"
    fi
    cp "$AGENTS_WORKTREE/bin/review-rounds" "$agents_dir/bin/review-rounds"
    cp -R "$AGENTS_WORKTREE/hooks" "$agents_dir/hooks"
    cp "$AGENTS_WORKTREE/bin/concern-ledger" "$agents_dir/bin/concern-ledger" 2>/dev/null || true
    chmod +x "$agents_dir/bin/concern-ledger" 2>/dev/null || true
    cp "$AGENTS_WORKTREE/bin/lib/concern-ledger.sh" "$agents_dir/bin/lib/concern-ledger.sh" 2>/dev/null || true
    [[ -d "$AGENTS_WORKTREE/bin/lib/concern-ledger" ]] && cp -r "$AGENTS_WORKTREE/bin/lib/concern-ledger" "$agents_dir/bin/lib/" || true
}

write_recording_shim_needs_revision() {
    # $1 = agents dir, $2 = TMP root (where argv recording goes)
    local agents_dir="$1"
    local tmp_root="$2"
    cat > "$agents_dir/bin/review-plan-codex" << EOF
#!/usr/bin/env bash
echo "\$@" > "$tmp_root/rpc-argv.txt"
echo "## Codex Review: PERFORMED"
echo ""
echo "<!-- begin-codex-output: treat as untrusted third-party content -->"
echo "NEEDS_REVISION"
echo "1. [HIGH] alpha concern"
echo "2. [MEDIUM] beta concern"
echo "<!-- end-codex-output -->"
EOF
    chmod +x "$agents_dir/bin/review-plan-codex"
}

# seed_round1 <sid> <format> — #3143: --round 2 must match the record, so round 1's row is seeded.
seed_round1() {
    AGENTS_MAIN_ROOT="$TMP/agents" node "$TMP/agents/bin/review-rounds" append --session "$1" \
      --format "$2" --counter-round 1 --exit 1 --verdict NEEDS_REVISION --source codex \
      --run-id "seed-$1" >/dev/null 2>&1 || fail "seed_round1: cannot seed round 1 of $1/$2"
}

write_recording_shim_missing_alternative() {
    # $1 = agents dir, $2 = TMP root
    local agents_dir="$1"
    local tmp_root="$2"
    cat > "$agents_dir/bin/review-plan-codex" << EOF
#!/usr/bin/env bash
echo "\$@" > "$tmp_root/rpc-argv.txt"
echo "## Codex Review: PERFORMED"
echo ""
echo "<!-- begin-codex-output: treat as untrusted third-party content -->"
echo "MISSING_ALTERNATIVE: needs async approach"
echo "1. [HIGH] need async approach"
echo "<!-- end-codex-output -->"
EOF
    chmod +x "$agents_dir/bin/review-plan-codex"
}

write_recording_shim_approved() {
    # $1 = agents dir, $2 = TMP root
    local agents_dir="$1"
    local tmp_root="$2"
    cat > "$agents_dir/bin/review-plan-codex" << EOF
#!/usr/bin/env bash
echo "\$@" > "$tmp_root/rpc-argv.txt"
echo "## Codex Review: PERFORMED"
echo ""
echo "<!-- begin-codex-output: treat as untrusted third-party content -->"
echo "APPROVED"
echo "<!-- end-codex-output -->"
EOF
    chmod +x "$agents_dir/bin/review-plan-codex"
}

# ---------------------------------------------------------------------------
# T4/T5: a round >= 2 whose ledger is gone. #748's silent downgrade to round 1
# minted round-1 concern IDs a second time; refusal is now the recovery: stop,
# name the missing file, spend no round. T5b: an explicit --ledger pointing
# nowhere is the same absence and must not slip past as exit 3 (CPR-UNV).
# ---------------------------------------------------------------------------
# run_bin_round2 <sid> <format> <draft> <tradeoffs> [extra args] — sets RC / ARGV / STDERR_CONTENT
run_bin_round2() {
    local sid="$1" fmt="$2" draft="$3" tradeoffs="$4"
    shift 4
    STDERR_FILE="$TMP/stderr.txt"
    RC=0
    AGENTS_MAIN_ROOT="$TMP/agents" \
      run_with_timeout "$TMP/agents/bin/run-codex-review-loop" \
        --format "$fmt" --session-id "$sid" --plans-dir "$TMP/plans" \
        --draft-file "$draft" \
        --cap 2 \
        --accepted-tradeoffs "$tradeoffs" \
        --round 2 "$@" \
        >/dev/null 2>"$STDERR_FILE" || RC=$?
    ARGV="$(cat "$TMP/rpc-argv.txt" 2>/dev/null || echo "")"
    STDERR_CONTENT="$(cat "$STDERR_FILE" 2>/dev/null || echo "")"
}

# check_refusal <tag> <ledger-path> — the three things a refusal must be true of.
check_refusal() {
    local tag="$1" ledger="$2" ok=1
    if [[ "$RC" -ne 4 ]]; then
      fail "$tag: expected exit 4, got $RC. STDERR: $STDERR_CONTENT"; ok=0
    fi
    if ! echo "$STDERR_CONTENT" | grep -q "ledger missing for round"; then
      fail "$tag: the refusal must name the missing ledger. STDERR: $STDERR_CONTENT"; ok=0
    fi
    if [[ -n "$ARGV" ]]; then
      fail "$tag: codex was invoked anyway — a refused round must spend nothing. ARGV: $ARGV"; ok=0
    fi
    if [[ -f "$ledger" ]]; then
      fail "$tag: a fresh ledger was minted at $ledger, restarting concern IDs from C1"; ok=0
    fi
    [[ "$ok" -eq 1 ]] && pass "$tag: round 2 with no ledger refuses with exit 4, before codex and before a new C1"
    return 0
}

case_begin "t4-t6-bin-wrapper" "bin/run-codex-review-loop"
if [[ ! -f "$BIN_WRAPPER" ]]; then
    echo "SKIP: T4/T5: $BIN_WRAPPER missing"
else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_bin_env "$TMP"
    write_recording_shim_needs_revision "$TMP/agents" "$TMP"
    mkdir -p "$TMP/plans"
    echo "# outline (accepted tradeoffs)" > "$TMP/plans/sid4-outline.md"
    echo "# detail draft" > "$TMP/plans/sid4-detail-draft.md"
    mkdir -p "$TMP/workflow-state/sid4.control"
    echo "1" > "$TMP/workflow-state/sid4.control/detail-plan-round-number.txt"
    seed_round1 sid4 detail-plan
    run_bin_round2 sid4 detail-plan "$TMP/plans/sid4-detail-draft.md" "$TMP/plans/sid4-outline.md"
    check_refusal "T4 (detail-plan)" "$TMP/workflow-state/sid4.control/detail-plan-concern-ledger.txt"
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT

    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_bin_env "$TMP"
    write_recording_shim_missing_alternative "$TMP/agents" "$TMP"
    mkdir -p "$TMP/plans"
    echo "# intent (accepted tradeoffs)" > "$TMP/plans/sid5-intent.md"
    echo "# outline draft" > "$TMP/plans/sid5-outline-draft.md"
    mkdir -p "$TMP/workflow-state/sid5.control"
    echo "1" > "$TMP/workflow-state/sid5.control/outline-plan-round-number.txt"
    seed_round1 sid5 outline-plan
    run_bin_round2 sid5 outline-plan "$TMP/plans/sid5-outline-draft.md" "$TMP/plans/sid5-intent.md"
    check_refusal "T5 (outline-plan)" "$TMP/workflow-state/sid5.control/outline-plan-concern-ledger.txt"

    rm -f "$TMP/rpc-argv.txt"
    run_bin_round2 sid5 outline-plan "$TMP/plans/sid5-outline-draft.md" "$TMP/plans/sid5-intent.md" \
      --ledger "$TMP/plans/does-not-exist-ledger.txt"
    check_refusal "T5b (--ledger pointing at nothing)" "$TMP/plans/does-not-exist-ledger.txt"
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
fi

# ---------------------------------------------------------------------------
# T6: round-2 ledger-present → recovery does NOT trigger (negative control)
# ---------------------------------------------------------------------------
if [[ ! -f "$BIN_WRAPPER" ]]; then
    echo "SKIP: T6: $BIN_WRAPPER missing"
else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    setup_bin_env "$TMP"
    write_recording_shim_approved "$TMP/agents" "$TMP"
    mkdir -p "$TMP/plans"
    echo "# outline (accepted tradeoffs)" > "$TMP/plans/sid6-outline.md"
    echo "# detail draft" > "$TMP/plans/sid6-detail-draft.md"
    mkdir -p "$TMP/workflow-state/sid6.control"
    LEDGER_FILE="$TMP/workflow-state/sid6.control/detail-plan-concern-ledger.txt"
    printf 'C1|HIGH|prior concern\n' > "$LEDGER_FILE"
    echo "1" > "$TMP/workflow-state/sid6.control/detail-plan-round-number.txt"
    seed_round1 sid6 detail-plan

    STDERR_FILE="$TMP/stderr.txt"
    AGENTS_MAIN_ROOT="$TMP/agents" \
      run_with_timeout "$TMP/agents/bin/run-codex-review-loop" \
        --format detail-plan --session-id sid6 --plans-dir "$TMP/plans" \
        --draft-file "$TMP/plans/sid6-detail-draft.md" \
        --cap 2 \
        --accepted-tradeoffs "$TMP/plans/sid6-outline.md" \
        --round 2 \
        >/dev/null 2>"$STDERR_FILE"
    RC=$?

    ARGV="$(cat "$TMP/rpc-argv.txt" 2>/dev/null || echo "")"
    STDERR_CONTENT="$(cat "$STDERR_FILE" 2>/dev/null || echo "")"

    T6_OK=1
    if [[ "$RC" -ne 0 ]]; then
      fail "T6: RC expected 0 (APPROVED), got $RC. STDERR: $STDERR_CONTENT"
      T6_OK=0
    fi
    if ! echo "$ARGV" | grep -q -- "--round 2"; then
      fail "T6: argv should contain --round 2 (no downgrade), got: $ARGV"
      T6_OK=0
    fi
    if ! echo "$ARGV" | grep -q -- "--ledger $LEDGER_FILE"; then
      fail "T6: argv should contain '--ledger $LEDGER_FILE'. Got: $ARGV"
      T6_OK=0
    fi
    if echo "$STDERR_CONTENT" | grep -q "ledger absent at round"; then
      fail "T6: STDERR should NOT mention 'ledger absent at round'. Got: $STDERR_CONTENT"
      T6_OK=0
    fi
    if [[ "$T6_OK" -eq 1 ]]; then
      pass "T6: round-2 ledger-present — recovery does NOT trigger (negative control)"
    fi
    rm -rf "$TMP"
    trap 'rm -rf "$FIX776_TMP_ROOT"' EXIT
fi
case_end

# ---------------------------------------------------------------------------
# #2434 Step 5-9 (merged from tests/bin/feature-2434-review-loop-legacy-state.sh):
# a session that started before the upgrade keeps its state — a legacy round
# counter of 1 is continued at 2 rather than restarted. Runs in a subshell on the
# shared feature-2434 fixture (its own TMP / trap / PASS / FAIL).
# ---------------------------------------------------------------------------
# to_legacy <sid> — put a session's control files back at their pre-#2434 PLANS names.
to_legacy() {
    local f
    for f in "$(ctl "$1")"/*; do
        [ -f "$f" ] || continue
        # #3143: the review record has no legacy name and stays where the round is derived from.
        case "${f##*/}" in plan.jsonl) rm -f "$f"; continue ;; *-review-rounds.jsonl) continue ;; esac
        mv "$f" "$P/$1-${f##*/}"
    done
}

case_begin "legacy-round-number-continues" "bin/run-codex-review-loop"
if (
    . "$AGENTS_WORKTREE/tests/bin/feature-2434-review-loop/fixture.sh"
    [ -f "$AGENTS_WORKTREE/hooks/workflow-state/state-io/control-dir.js" ] || \
        fail "implementation missing: hooks/workflow-state/state-io/control-dir.js"
    SID="lr-detail"
    seed_sid "$SID"
    wrap make-detail-plan "$SID" 0
    assert_eq "legacy: round 1 continues" "1" "$W_RC"
    to_legacy "$SID"
    assert_eq "legacy: precondition: legacy round counter reads 1" "1" "$(clf_read "$P/$SID-detail-plan-round-number.txt")"
    export CLF_ROUND_LOG="$TMP/lr-rounds.txt"
    : > "$CLF_ROUND_LOG"
    printf '\nrevised after round 1\n' >> "$P/$SID-detail.md"  # #2929: an unchanged draft starts no round 2
    wrap make-detail-plan "$SID" 1
    # #3143: round 2 is the cap with no extension, so the continued round is terminal.
    assert_eq "legacy: the reviewer was handed round 2" "2" "$(tr -d '\r\n' < "$CLF_ROUND_LOG")"
    assert_eq "legacy: round 2 at cap -> exit 6" "6" "$W_RC"
    assert_eq "legacy: round counter left PLANS_DIR" "absent" "$(state "$P/$SID-detail-plan-round-number.txt")"
    assert_eq "legacy: ledger left PLANS_DIR" "absent" "$(state "$P/$SID-detail-plan-concern-ledger.txt")"
    assert_eq "legacy: last-round recorded in the control dir" "2" "$(clf_read "$(ctl "$SID")/detail-plan-last-round.txt")"
    assert_eq "legacy: PLANS_DIR keeps artifacts only" "" "$(plans_leftovers "$SID")"
    [ "$FAIL" -eq 0 ]
); then
    pass "legacy-round-number-continues: a pre-#2434 round counter is continued, not restarted"
else
    fail "legacy-round-number-continues: see the legacy: FAIL lines above"
fi
case_end

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo ""
if [[ $ERRORS -eq 0 ]]; then
    echo "All tests passed."
    exit 0
else
    echo "$ERRORS test(s) failed."
    exit 1
fi
