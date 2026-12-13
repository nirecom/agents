#!/bin/bash
# Tests: bin/get-config-var
# Tags: bin, shell, env, config, tests, scope:common
# Tests for bin/get-config-var helper used by confirm-flags feature.
# L3 gap: the real ~/.local/bin symlink reading the actual user .env, and the pwsh
# variant (tests/bin/fix-get-config-var-hardening.Tests.ps1); checked at
# WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh (pwsh-required).
# Categories: Unit (--is-off matrix, missing arg); Narrow (tmpdir .env via
# AGENTS_MAIN_ROOT, process.env precedence, default fallback, clean-PATH lookup);
# Edge (quoted values, spaces in the root path); Security (path traversal in the
# root, shell metachars in the arg name, idempotency).
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HELPER="$REPO_ROOT/bin/get-config-var"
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

# Windows-compatible tmpdir (matches existing tests' pattern)
_NODE_TMPDIR=$(node -e "process.stdout.write(require('os').tmpdir())" 2>/dev/null || echo "")
if [[ "$_NODE_TMPDIR" =~ ^[A-Za-z]: ]]; then
    _DRIVE=$(echo "$_NODE_TMPDIR" | cut -c1 | tr 'A-Z' 'a-z')
    _REST=$(echo "$_NODE_TMPDIR" | cut -c3- | tr '\\' '/')
    _BASH_WIN_TMPDIR="/${_DRIVE}${_REST}"
    TMPDIR_BASE=$(mktemp -d "${_BASH_WIN_TMPDIR}/cctests.XXXXXXXX")
else
    TMPDIR_BASE=$(mktemp -d)
fi
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Always isolate AGENTS_MAIN_ROOT per case unless overridden.
# Some tests deliberately export it; reset between cases.
unset_isolated_env() {
    unset AGENTS_MAIN_ROOT
    unset CONFIRM_INTENT
    unset CONFIRM_OUTLINE
    unset CONFIRM_DETAIL
    unset CONFIRM_TESTS
    unset CONFIRM_WORKTREE
    unset GETCFG_TESTVAR
}

# Helper: invoke and capture exit code without aborting the script.
# Usage: capture_exit <expected_exit> <test_name> -- <cmd> [args...]
capture_exit() {
    local expected="$1" name="$2"; shift 2
    [ "$1" = "--" ] && shift
    local rc=0
    "$@" >/dev/null 2>&1 || rc=$?
    if [ "$rc" = "$expected" ]; then
        pass "$name"
    else
        fail "$name (expected exit $expected, got $rc)"
    fi
}

# ---------------------------------------------------------------------------
# Unit: --is-off truthy values (exit 0)
# ---------------------------------------------------------------------------
echo "=== Unit: --is-off truthy (exit 0) ==="
for v in off OFF Off; do
    unset_isolated_env
    export GETCFG_TESTVAR="$v"
    capture_exit 0 "is-off exits 0 for '$v'" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on
done

# ---------------------------------------------------------------------------
# Unit: --is-off non-OFF values
# ---------------------------------------------------------------------------
echo "=== Unit: --is-off non-OFF values ==="
# 'on' explicit — explicit ON, exit 1
unset_isolated_env; export GETCFG_TESTVAR="on"
capture_exit 1 "is-off exits 1 for 'on'" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# empty value resolves to default 'on' (substitution), which is an explicit ON → exit 1
unset_isolated_env; export GETCFG_TESTVAR=""
capture_exit 1 "is-off exits 1 for empty value (default 'on' substitutes)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# unknown value — exit 3 (unrecognized)
unset_isolated_env; export GETCFG_TESTVAR="maybe"
capture_exit 3 "is-off exits 3 for 'maybe' (unrecognized value)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# leading space — NO trim, so " off" != "off" → unrecognized, exit 3
unset_isolated_env; export GETCFG_TESTVAR=" off"
capture_exit 3 "is-off exits 3 for ' off' (unrecognized)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# trailing space → unrecognized, exit 3
unset_isolated_env; export GETCFG_TESTVAR="off "
capture_exit 3 "is-off exits 3 for 'off ' (unrecognized)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# formerly-synonymous OFF values now exit 3 (vocabulary: off/on only)
for v in 0 false no disabled; do
    unset_isolated_env
    export GETCFG_TESTVAR="$v"
    capture_exit 3 "is-off exits 3 for '$v' (not in off/on vocabulary)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on
done

# ---------------------------------------------------------------------------
# Unit: --is-off explicit ON values (exit 1)
# ---------------------------------------------------------------------------
echo "=== Unit: --is-off explicit ON values (exit 1) ==="
for v in on ON On; do
    unset_isolated_env
    export GETCFG_TESTVAR="$v"
    capture_exit 1 "is-off exits 1 for explicit ON '$v'" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR off
done

# formerly-synonymous ON values now exit 3 (vocabulary: off/on only)
for v in 1 true yes enabled; do
    unset_isolated_env
    export GETCFG_TESTVAR="$v"
    capture_exit 3 "is-off exits 3 for '$v' (not in off/on vocabulary)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR off
done

# ---------------------------------------------------------------------------
# Unit: --is-off exit code matrix (#954 hardening)
# ---------------------------------------------------------------------------
# pre-implementation: these tests assert post-#954 behaviour and will fail
# until /write-code updates bin/get-config-var.
echo "=== Unit: --is-off exit code matrix (#954 hardening) ==="

# Typo value → exit 3 + stderr mentions 'unrecognized'
unset_isolated_env; export GETCFG_TESTVAR="offf"
capture_exit 3 "typo 'offf' exits 3 (unrecognized)" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on  # pre-implementation
unset_isolated_env; export GETCFG_TESTVAR="offf"
err=$(run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on 2>&1 >/dev/null || true)
if echo "$err" | grep -qi "unrecognized"; then
    pass "typo value stderr contains 'unrecognized'"
else
    fail "typo value stderr should contain 'unrecognized', got: '$err'"  # pre-implementation
fi

# Unset key, no default arg → exit 2 (no value resolvable)
unset_isolated_env
capture_exit 2 "unset key + no default exits 2" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR  # pre-implementation

# Unset key, default 'off' → exit 0 (default supplied → drives result)
unset_isolated_env
capture_exit 0 "unset key + default 'off' exits 0" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR off

# Unset key, default 'on' → exit 1 (default ON)
unset_isolated_env
capture_exit 1 "unset key + default 'on' exits 1" -- run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on

# Internal failure: copy helper to a dir with no sibling hooks/lib/load-env.js
# and unset AGENTS_MAIN_ROOT so the require() chain cannot resolve.
mkdir -p "$TMPDIR_BASE/helpers"
cp "$HELPER" "$TMPDIR_BASE/helpers/get-config-var"
chmod +x "$TMPDIR_BASE/helpers/get-config-var" 2>/dev/null || true
unset_isolated_env
capture_exit 4 "internal failure exits 4 (no load-env.js)" -- run_with_timeout "$TMPDIR_BASE/helpers/get-config-var" --is-off GETCFG_TESTVAR on  # pre-implementation

# ---------------------------------------------------------------------------
# Unit: --is-off produces no stdout
# ---------------------------------------------------------------------------
echo "=== Unit: --is-off has empty stdout ==="
unset_isolated_env; export GETCFG_TESTVAR="off"
out=$(run_with_timeout "$HELPER" --is-off GETCFG_TESTVAR on 2>/dev/null || true)
if [ -z "$out" ]; then
    pass "is-off mode produces empty stdout"
else
    fail "is-off mode stdout should be empty, got: '$out'"
fi

# ---------------------------------------------------------------------------
# Unit: missing arg → exit 64 (EX_USAGE) + stderr contains "usage"
# ---------------------------------------------------------------------------
# pre-implementation: usage-error exit code moves 2 → 64 per #954.
echo "=== Unit: missing arg → exit 64 + 'usage' ==="
unset_isolated_env
err=$(run_with_timeout "$HELPER" 2>&1 >/dev/null || true)
rc=0
run_with_timeout "$HELPER" >/dev/null 2>&1 || rc=$?
if [ "$rc" = "64" ]; then
    pass "no-arg exits 64"
else
    fail "no-arg should exit 64, got $rc"  # pre-implementation
fi
if echo "$err" | grep -qi "usage"; then
    pass "no-arg stderr contains 'usage'"
else
    fail "no-arg stderr should contain 'usage', got: '$err'"
fi

# ---------------------------------------------------------------------------
# Narrow: tmpdir .env + AGENTS_MAIN_ROOT → value-mode prints value
# ---------------------------------------------------------------------------
echo "=== Narrow: AGENTS_MAIN_ROOT + .env value lookup ==="
NDIR1="$TMPDIR_BASE/cfg1"
mkdir -p "$NDIR1"
# Write .env via printf to avoid the .env block hook on Edit/Read tools
printf 'CONFIRM_OUTLINE=off\nCONFIRM_DETAIL=on\n' > "$NDIR1/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR1"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>/dev/null || true)
if [ "$val" = "off" ]; then
    pass "value-mode reads .env: CONFIRM_OUTLINE=off"
else
    fail "value-mode should print 'off', got: '$val'"
fi
val=$(run_with_timeout "$HELPER" CONFIRM_DETAIL off 2>/dev/null || true)
if [ "$val" = "on" ]; then
    pass "value-mode reads .env: CONFIRM_DETAIL=on"
else
    fail "value-mode should print 'on', got: '$val'"
fi

# ---------------------------------------------------------------------------
# Narrow: process.env wins over .env
# ---------------------------------------------------------------------------
echo "=== Narrow: process.env precedence over .env ==="
NDIR2="$TMPDIR_BASE/cfg2"
mkdir -p "$NDIR2"
printf 'CONFIRM_OUTLINE=off\nCONFIRM_TESTS=off\n' > "$NDIR2/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR2"
export CONFIRM_TESTS="on"
val=$(run_with_timeout "$HELPER" CONFIRM_TESTS off 2>/dev/null || true)
if [ "$val" = "on" ]; then
    pass "process.env wins over .env (non-plan key CONFIRM_TESTS)"
else
    fail "process.env should override .env for CONFIRM_TESTS, got: '$val' (expected 'on')"
fi
# #2726/#2729: a plan-stage key (CONFIRM_INTENT/OUTLINE/DETAIL) is read from .env only.
export CONFIRM_OUTLINE="on"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>/dev/null || true)
if [ "$val" = "off" ]; then
    pass "plan key: an exported CONFIRM_OUTLINE=on is ignored, .env off wins"
else
    fail "plan key: export must be ignored for CONFIRM_OUTLINE, got: '$val' (expected 'off')"
fi

# ---------------------------------------------------------------------------
# Narrow: default fallback — missing key / missing .env / empty .env
# ---------------------------------------------------------------------------
echo "=== Narrow: default fallback ==="
# Missing key in .env
NDIR3="$TMPDIR_BASE/cfg3"
mkdir -p "$NDIR3"
printf 'OTHER_KEY=foo\n' > "$NDIR3/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR3"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>/dev/null || true)
if [ "$val" = "on" ]; then
    pass "missing key falls back to default arg"
else
    fail "missing key should print default 'on', got: '$val'"
fi

# Missing .env file
NDIR4="$TMPDIR_BASE/cfg4-no-env"
mkdir -p "$NDIR4"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR4"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>/dev/null || true)
if [ "$val" = "on" ]; then
    pass "missing .env falls back to default arg"
else
    fail "missing .env should print default, got: '$val'"
fi

# Empty .env file
NDIR5="$TMPDIR_BASE/cfg5-empty"
mkdir -p "$NDIR5"
: > "$NDIR5/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR5"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE off 2>/dev/null || true)
if [ "$val" = "off" ]; then
    pass "empty .env falls back to default arg"
else
    fail "empty .env should print default 'off', got: '$val'"
fi

# ---------------------------------------------------------------------------
# Narrow: command string contains no `.env` token (block-dotenv compatibility)
# ---------------------------------------------------------------------------
echo "=== Narrow: command pattern has no '.env' token ==="
CMD_STRING='get-config-var --is-off CONFIRM_OUTLINE on && echo OFF || echo ON'
# Regex check: look for `.env` as a standalone path-like token.
# block-dotenv tokenizes and checks isDotenvPath on basename — any `.env`
# at a word boundary in the command would be flagged.
if echo "$CMD_STRING" | grep -E '(^|[[:space:]/])\.env([[:space:]/]|$|\.)' >/dev/null 2>&1; then
    fail "command string contains '.env' token: $CMD_STRING"
else
    pass "command string is free of '.env' tokens"
fi

# ---------------------------------------------------------------------------
# Narrow: clean PATH lookup (~/.local/bin)
# ---------------------------------------------------------------------------
echo "=== Narrow: clean-PATH lookup via ~/.local/bin ==="
LOCAL_BIN="$HOME/.local/bin/get-config-var"
if [ ! -e "$LOCAL_BIN" ]; then
    echo "SKIP: ~/.local/bin/get-config-var not installed yet (dotfileslink hasn't run)"
else
    unset_isolated_env
    # Use a minimal PATH that includes only ~/.local/bin and /usr/bin
    rc=0
    PATH="$HOME/.local/bin:/usr/bin" run_with_timeout bash -c 'command -v get-config-var >/dev/null' >/dev/null 2>&1 || rc=$?
    if [ "$rc" = "0" ]; then
        pass "get-config-var is on PATH via ~/.local/bin"
    else
        fail "get-config-var not found with clean PATH=~/.local/bin:/usr/bin"
    fi
fi

# ---------------------------------------------------------------------------
# Edge: quoted .env value
# ---------------------------------------------------------------------------
echo "=== Edge: quoted .env value ==="
NDIR6="$TMPDIR_BASE/cfg6-quoted"
mkdir -p "$NDIR6"
printf 'CONFIRM_TESTS="off"\n' > "$NDIR6/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR6"
capture_exit 0 "quoted value 'off' parses as OFF" -- run_with_timeout "$HELPER" --is-off CONFIRM_TESTS on

# ---------------------------------------------------------------------------
# Edge: AGENTS_MAIN_ROOT path containing spaces
# ---------------------------------------------------------------------------
echo "=== Edge: AGENTS_MAIN_ROOT with spaces ==="
NDIR7="$TMPDIR_BASE/cfg dir with spaces"
mkdir -p "$NDIR7"
printf 'CONFIRM_OUTLINE=off\n' > "$NDIR7/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR7"
val=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>/dev/null || true)
if [ "$val" = "off" ]; then
    pass "AGENTS_MAIN_ROOT with spaces resolves"
else
    fail "AGENTS_MAIN_ROOT with spaces should resolve, got: '$val'"
fi

# ---------------------------------------------------------------------------
# Security: path traversal in AGENTS_MAIN_ROOT
# ---------------------------------------------------------------------------
echo "=== Security: path traversal in AGENTS_MAIN_ROOT ==="
unset_isolated_env
export AGENTS_MAIN_ROOT="../../etc"
rc=0
out=$(run_with_timeout "$HELPER" CONFIRM_OUTLINE on 2>&1) || rc=$?
# Should fall back silently to default, no error/leakage; default 'on' printed
if [ "$rc" = "0" ] && [ "$out" = "on" ]; then
    pass "path traversal silently falls back to default"
else
    fail "path traversal should silently default to 'on' (rc=$rc, out='$out')"
fi
# Also ensure stderr did not leak system paths (no /etc/passwd-style output)
if echo "$out" | grep -E '(/etc/|root:|bin/bash)' >/dev/null 2>&1; then
    fail "traversal leaked system path content"
else
    pass "traversal did not leak system content"
fi

# ---------------------------------------------------------------------------
# Security: shell metacharacters in arg name
# ---------------------------------------------------------------------------
echo "=== Security: shell metachars in arg name ==="
unset_isolated_env
# semicolon should not start a subshell — must be rejected or treated as a
# literal arg name (which won't match anything and falls back to default)
rc=0
out=$(run_with_timeout "$HELPER" 'CONFIRM_OUTLINE; echo INJECTED' on 2>&1) || rc=$?
if echo "$out" | grep -q "INJECTED"; then
    fail "semicolon injection executed (output: '$out')"
else
    pass "semicolon in arg name is not interpreted as shell command"
fi
# Backticks
out=$(run_with_timeout "$HELPER" 'CONFIRM_OUTLINE`echo INJ`' on 2>&1) || true
if echo "$out" | grep -q "INJ"; then
    fail "backtick injection executed (output: '$out')"
else
    pass "backticks in arg name are not interpreted"
fi

# ---------------------------------------------------------------------------
# Security idempotency: two consecutive calls yield same result
# ---------------------------------------------------------------------------
echo "=== Security: idempotency ==="
NDIR8="$TMPDIR_BASE/cfg8-idem"
mkdir -p "$NDIR8"
printf 'CONFIRM_OUTLINE=off\n' > "$NDIR8/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$NDIR8"
out1=$(run_with_timeout "$HELPER" --is-off CONFIRM_OUTLINE on 2>&1; echo "EXIT=$?")
out2=$(run_with_timeout "$HELPER" --is-off CONFIRM_OUTLINE on 2>&1; echo "EXIT=$?")
if [ "$out1" = "$out2" ]; then
    pass "two consecutive calls produce identical output + exit"
else
    fail "idempotency broken: '$out1' vs '$out2'"
fi

# ---------------------------------------------------------------------------
# Regression: #893 symlink install resolves real agents repo
# ---------------------------------------------------------------------------
# pre-implementation: symlink resolution relies on the #893 fix to readlink
# the script path. On Windows without Developer Mode the symlink creation
# itself fails (silent skip).
echo "=== Regression: #893 symlink install ==="
FAKE_AGENTS="$TMPDIR_BASE/fake-agents"
FAKE_HOME="$TMPDIR_BASE/fake-home"
mkdir -p "$FAKE_AGENTS/hooks/lib" "$FAKE_HOME"
cp "$REPO_ROOT/hooks/lib/load-env.js" "$FAKE_AGENTS/hooks/lib/load-env.js"
# Transitive requires of load-env.js: ./script-checkout-root -> ./path-normalize
cp "$REPO_ROOT/hooks/lib/script-checkout-root.js" "$FAKE_AGENTS/hooks/lib/script-checkout-root.js"
cp "$REPO_ROOT/hooks/lib/path-normalize.js" "$FAKE_AGENTS/hooks/lib/path-normalize.js"
printf 'CONFIRM_DETAIL=off\n' > "$FAKE_AGENTS/.env"

ln_ok=1
ln -s "$HELPER" "$FAKE_HOME/get-config-var" 2>/dev/null || ln_ok=0
if [ "$ln_ok" = "0" ] || [ ! -L "$FAKE_HOME/get-config-var" ]; then
    echo "SKIP: symlink creation not available (Windows non-dev-mode?)"
else
    unset_isolated_env
    capture_exit 0 "symlink resolves real repo (AGENTS_MAIN_ROOT wins)" -- run_with_timeout env AGENTS_MAIN_ROOT="$FAKE_AGENTS" "$FAKE_HOME/get-config-var" --is-off CONFIRM_DETAIL on  # pre-implementation
    val=$(AGENTS_MAIN_ROOT="$FAKE_AGENTS" run_with_timeout "$FAKE_HOME/get-config-var" CONFIRM_DETAIL on 2>/dev/null || true)
    if [ "$val" = "off" ]; then
        pass "symlink value-mode reads .env via AGENTS_MAIN_ROOT"
    else
        fail "symlink value-mode should print 'off', got: '$val'"  # pre-implementation
    fi
fi

# ---------------------------------------------------------------------------
# Call-site: fail-closed [ -x ] guard (static check)
# ---------------------------------------------------------------------------
# pre-implementation: guards will be added by /write-code per #954.
echo "=== Call-site: fail-closed [ -x ] guard (static check) ==="
PHASE5="$REPO_ROOT/tests/feature-644-agent-delegation/phase5-main-transcript-no-delegated-output.sh"
SETTINGS_E2E="$REPO_ROOT/tests/hooks/feature-robust-workflow/settings-e2e.sh"
if [ -f "$PHASE5" ] && grep -q '\[ -x.*bin/get-config-var' "$PHASE5"; then
    pass "phase5: [ -x ] guard present"
else
    fail "phase5: [ -x ] guard missing"  # pre-implementation
fi
if [ -f "$SETTINGS_E2E" ] && grep -q '\[ -x.*bin/get-config-var' "$SETTINGS_E2E"; then
    pass "settings-e2e: [ -x ] guard present"
else
    fail "settings-e2e: [ -x ] guard missing"  # pre-implementation
fi

# #2508 --multi and #2361 provenance cases live in their own part.
# shellcheck source=./feature-confirm-flags-helper/multi-and-provenance.sh
. "$(dirname "$0")/feature-confirm-flags-helper/multi-and-provenance.sh"

# ---------------------------------------------------------------------------
echo
if [ "$ERRORS" -eq 0 ]; then
    echo "All tests passed."
    exit 0
else
    echo "$ERRORS test(s) failed."
    exit 1
fi
