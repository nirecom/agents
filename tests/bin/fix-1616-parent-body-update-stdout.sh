#!/bin/bash
# tests/bin/fix-1616-parent-body-update-stdout.sh
# Tests: bin/github-issues/parent-body-update.sh
# Tags: parent-body-update, issue-close, github, stdout-contract, gh-cli, scope:common, pwsh-not-required, issue-body-loss
#
# Issue #1616 — parent-body-update.sh's final `gh issue edit "$PARENT" --body` had no redirection, so the real gh
# leaked the parent issue URL onto stdout of a script whose contract is "no stdout, exit code carries the result".
# Fixed state asserted here: stdout+stderr silenced (`>/dev/null 2>&1`) while failure stays visible (WARN on
# stderr, non-zero exit) — silencing must not swallow the error signal.
# TL3 gap (NOT caught): real `gh issue edit --body` output per gh version; real API rejections (permissions,
# body size, concurrent modification). Mitigation: bin/check-verification-gate.sh category skill-orchestration.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PARENT_SCRIPT="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/parent-body-update.sh"
MOCK_DIR="$SCRIPT_CHECKOUT_ROOT/tests/fixtures/gh-mock"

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

if [ ! -f "$PARENT_SCRIPT" ]; then
    echo "FAIL: precondition missing — bin/github-issues/parent-body-update.sh"
    echo ""
    echo "Results: 0 passed, 1 failed"
    exit 1
fi

for f in gh doc-append git; do
    if [ -f "$MOCK_DIR/$f" ] && [ ! -x "$MOCK_DIR/$f" ]; then
        chmod +x "$MOCK_DIR/$f" 2>/dev/null || true
    fi
done

setup_tmp() {
    TMP="$(mktemp -d)"
    # The user-block guard reads the old issue via `gh api graphql` through node (never the bash mock on
    # Windows); the helper's gh.exe stub answers it with a body without a <user> block.
    . "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-guard-fetch-stub.sh"
    gh_guard_fetch_stub_install "$TMP/guard-stub"
    export PATH="$MOCK_DIR:$PATH"
    export GH_MOCK_COMMENT_LOG="$TMP/comments.log"
    : > "$GH_MOCK_COMMENT_LOG"
}

teardown_tmp() {
    if [ -n "${TMP:-}" ] && [ -d "$TMP" ]; then
        export PATH="${PATH#"$MOCK_DIR:"}"
        rm -rf "$TMP"
    fi
    unset GH_MOCK_COMMENT_LOG GH_META_LABEL GH_MOCK_EDIT_RC 2>/dev/null || true
}

# Config-dependent env vars pinned explicitly in EVERY case below
# (rules/test-design.md "Config-dependent branches"), never relying on the mock's default:
#   GH_META_LABEL   — parent-body-update.sh:40-44 meta short-circuit.
#                     "false" = non-meta parent, so the script proceeds to the edit under test.
#   GH_MOCK_EDIT_RC — exit code of the mocked `gh issue edit "$PARENT" --body`. "0" = success.

# ---------------------------------------------------------------------------
# T2-1: parent_42 → exit 0, stdout completely empty, side effect preserved.
# Pre-fix RED: the unredirected gh issue edit leaks the parent issue URL.
# ---------------------------------------------------------------------------
setup_tmp
OUT=$(GH_MOCK_SCENARIO=parent_42 GH_META_LABEL=false GH_MOCK_EDIT_RC=0 \
    run_with_timeout 15 bash "$PARENT_SCRIPT" owner/repo 42 2>/dev/null)
RC=$?
LOG=$(cat "$GH_MOCK_COMMENT_LOG" 2>/dev/null)
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && echo "$LOG" | grep -q "EDIT_PARENT_99:"; then
    pass "T2-1: parent exists → exit 0, stdout empty, parent body still edited"
else
    fail "T2-1: expected exit 0 + empty stdout + EDIT_PARENT_99 side effect; got rc=$RC stdout='$OUT' log='$LOG'"
fi
teardown_tmp

# ---------------------------------------------------------------------------
# T2-2: parent_empty (no parent) → early return, stdout empty, exit 0.
# Regression guard on an already-correct path (green before and after the fix).
# ---------------------------------------------------------------------------
setup_tmp
OUT=$(GH_MOCK_SCENARIO=parent_empty GH_META_LABEL=false GH_MOCK_EDIT_RC=0 \
    run_with_timeout 15 bash "$PARENT_SCRIPT" owner/repo 42 2>/dev/null)
RC=$?
LOG=$(cat "$GH_MOCK_COMMENT_LOG" 2>/dev/null)
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && ! echo "$LOG" | grep -q "EDIT_PARENT_"; then
    pass "T2-2: no parent → exit 0, stdout empty, no edit"
else
    fail "T2-2: expected exit 0 + empty stdout + no edit; got rc=$RC stdout='$OUT' log='$LOG'"
fi
teardown_tmp

# ---------------------------------------------------------------------------
# T2-3: gh issue edit fails → exit 1, WARN on stderr, stdout still empty.
# Silencing stdout must NOT hide the failure — the fix has to add an explicit
# `if ! ... ; then echo WARN >&2; exit 1; fi` wrapper.
# Non-vacuity: the failing mock emits a distinct canary on BOTH streams
# (GHCANARY_EDIT_STDOUT_LEAK / GHCANARY_EDIT_STDERR_LEAK), so this case proves
# the `>/dev/null 2>&1` at parent-body-update.sh:49 really swallows the raw gh
# output on the FAILURE path — not just the success path. The only stderr the
# caller may see is the script's own WARN line.
# ---------------------------------------------------------------------------
setup_tmp
ERR_FILE="$TMP/stderr.txt"
OUT=$(GH_MOCK_SCENARIO=parent_42 GH_META_LABEL=false GH_MOCK_EDIT_RC=1 \
    run_with_timeout 15 bash "$PARENT_SCRIPT" owner/repo 42 2>"$ERR_FILE")
RC=$?
ERR=$(cat "$ERR_FILE" 2>/dev/null)
T2_3_ERR_LINES=$(printf '%s' "$ERR" | grep -c . 2>/dev/null || echo 0)
if [ "$RC" -eq 1 ] \
   && [ -z "$OUT" ] \
   && ! printf '%s' "$OUT" | grep -q "GHCANARY_" \
   && echo "$ERR" | grep -q "WARN: parent body update failed for #99" \
   && ! echo "$ERR" | grep -q "GHCANARY_" \
   && [ "$T2_3_ERR_LINES" -eq 1 ]; then
    pass "T2-3: gh issue edit failure → exit 1, only own WARN on stderr, no canary on either stream"
else
    fail "T2-3: expected exit 1 + sole WARN line on stderr + empty stdout + no GHCANARY_ leak; got rc=$RC stdout='$OUT' stderr='$ERR'"
fi
teardown_tmp

# ---------------------------------------------------------------------------
# T2-4 (static): the parent-body write must be fully silenced.
# Permanent regression guard on the FIXED state — RED until #1616 lands.
# ---------------------------------------------------------------------------
MATCHES=$(grep -nE 'gh issue edit "\$PARENT" --body' "$PARENT_SCRIPT" || true)
if [ -z "$MATCHES" ]; then
    fail "T2-4: no 'gh issue edit \"\$PARENT\" --body' line found (call site moved?)"
else
    BAD=""
    while IFS= read -r ln; do
        case "$ln" in
            *'>/dev/null 2>&1'*) ;;
            *) BAD="$BAD$ln"$'\n' ;;
        esac
    done <<< "$MATCHES"
    if [ -z "$BAD" ]; then
        pass "T2-4: parent-body write fully silenced (>/dev/null 2>&1)"
    else
        fail "T2-4: parent-body write still leaks stdout (missing '>/dev/null 2>&1'):
$BAD"
    fi
fi

# ---------------------------------------------------------------------------
# T3 (#1914): a parent body that was not read or replaced properly must never reach `gh issue edit`.
# The gh mock cannot fail a body read, so a shim ahead of it on PATH injects the failure per SHIM_FAIL.
# A skip must leave exactly one stderr line: the user-block guard's refusal prints two with the same
# prefix, so the count proves the script stopped at the read / replace step.
# ---------------------------------------------------------------------------
SHIM_REAL_PERL="$(command -v perl)"
export SHIM_REAL_PERL SHIM_MOCK_GH="$MOCK_DIR/gh"

install_shims() {
    mkdir -p "${TMP:?}/shim"
    cat > "$TMP/shim/gh" <<'SHIM'
#!/bin/bash
case "${SHIM_FAIL:-}:$*" in
    "view:issue view 99 --json body"*) exit 1 ;;
    "view-partial:issue view 99 --json body"*) printf -- '- [ ] #42 child\nhalf a li'; exit 1 ;;
esac
exec "$SHIM_MOCK_GH" "$@"
SHIM
    cat > "$TMP/shim/perl" <<'SHIM'
#!/bin/bash
if [ "${SHIM_FAIL:-}" = perl ] && [ "${1:-}" = -pe ]; then
    cat >/dev/null
    printf -- '- [x] #42 child\nhalf a li'
    exit 1
fi
exec "$SHIM_REAL_PERL" "$@"
SHIM
    chmod +x "$TMP/shim/gh" "$TMP/shim/perl"
}

# run_t3 <SHIM_FAIL value or ""> <parent body> [third script argument] — sets RC, OUT, ERR, LOG, EDITS, CALLS.
# T3_SCENARIO picks the mock's parent lookup: parent_42 (#42's parent is #99) unless a case overrides it.
run_t3() {
    setup_tmp
    install_shims
    : > "$TMP/calls.log"
    OUT=$(PATH="$TMP/shim:$PATH" SHIM_FAIL="$1" GH_MOCK_BODY_FOR_99="$2" GH_MOCK_CALL_LOG="$TMP/calls.log" \
        GH_MOCK_SCENARIO="${T3_SCENARIO:-parent_42}" GH_META_LABEL=false GH_MOCK_EDIT_RC=0 \
        run_with_timeout 15 bash "$PARENT_SCRIPT" owner/repo 42 "${@:3}" 2>"$TMP/stderr.txt")
    RC=$?
    ERR=$(cat "$TMP/stderr.txt")
    LOG=$(cat "$GH_MOCK_COMMENT_LOG")
    EDITS=$(grep -c '^issue edit ' "$TMP/calls.log")
    CALLS=$(grep -c '' "$TMP/calls.log")
    teardown_tmp
}

# expect_skip <case> <expected rc> <SHIM_FAIL value or ""> <parent body> [approved parent]
expect_skip() {
    run_t3 "${@:3}"
    if [ "$RC" -eq "$2" ] && [ -z "$OUT" ] && [ "$EDITS" -eq 0 ] && [ -z "$LOG" ] \
       && [[ "$ERR" == "WARN: parent body update skipped for #${5:-99}:"* ]] && [[ "$ERR" != *$'\n'* ]]; then
        pass "$1 → exit $2, one WARN line, no edit, stdout empty"
    else
        fail "$1: expected exit $2 + sole WARN line + no edit; got rc=$RC edits=$EDITS stdout='$OUT' stderr='$ERR' log='$LOG'"
    fi
}

T3_BODY=$'Intro line\n\n- [ ] #42 child\n- [ ] #420 other child\n- [ ] #43 sibling\n- [x] #44 done\n\nOutro `code` $HOME "quoted"'

expect_skip "T3-1: body read fails with no output"         1 view         "$T3_BODY"
expect_skip "T3-2: body read fails after partial output"   1 view-partial "$T3_BODY"
expect_skip "T3-3: body read succeeds but is empty"        0 ""           ""
expect_skip "T3-4: body is only spaces, tabs and newlines" 0 ""           $' \n\t\n  \n'
expect_skip "T3-5: replacement fails after partial output" 1 perl         "$T3_BODY"

# expect_update <case> [approved parent] — one edit of #99, and only #42's checkbox differs.
expect_update() {
    local want="EDIT_PARENT_99: ${T3_BODY/- \[ \] #42 child/- [x] #42 child}"
    run_t3 "" "$T3_BODY" "${@:2}"
    if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && [ -z "$ERR" ] && [ "$EDITS" -eq 1 ] && [ "$LOG" = "$want" ] \
       && [ "$want" != "EDIT_PARENT_99: $T3_BODY" ] && [ "$CALLS" -gt 1 ]; then
        pass "$1 → one edit, only the #42 checkbox changes"
    else
        fail "$1: expected one edit with '$want'; got rc=$RC edits=$EDITS calls=$CALLS stdout='$OUT' stderr='$ERR' log='$LOG'"
    fi
}

# Positive control through the same shims.
expect_update "T3-6: normal body"

# ---------------------------------------------------------------------------
# T4 (#2708): the optional third argument is the parent the user approved; no other parent is written.
# Without it, a missing parent stays exit 0 (T2-2).
# ---------------------------------------------------------------------------
expect_update "T4-1: the parent is the approved one" 99
expect_skip "T4-2: the parent is another issue" 1 "" "$T3_BODY" 98
T3_SCENARIO=parent_empty
expect_skip "T4-3: the parent is gone" 1 "" "$T3_BODY" 99
T3_SCENARIO=parent_42

# expect_usage <case> <third argument> — rejected before the first gh call (T4-1 shows that calls are recorded).
expect_usage() {
    run_t3 "" "$T3_BODY" "$2"
    if [ "$RC" -eq 1 ] && [ -z "$OUT" ] && [ -n "$ERR" ] && [ "$CALLS" -eq 0 ] && [ -z "$LOG" ]; then
        pass "$1 → exit 1, message on stderr, no gh call"
    else
        fail "$1: expected exit 1 + a message + no gh call; got rc=$RC calls=$CALLS stdout='$OUT' stderr='$ERR' log='$LOG'"
    fi
}
expect_usage "T4-4: an empty approved parent"                    ""
expect_usage "T4-5: an approved parent with a leading hash"      "#99"
expect_usage "T4-6: an approved parent with trailing characters" "99x"
expect_usage "T4-7: digits on the first of two lines only"       $'99\nx'

echo ""
echo "Results: $PASS passed, $FAIL failed"
exit $((FAIL > 0 ? 1 : 0))
