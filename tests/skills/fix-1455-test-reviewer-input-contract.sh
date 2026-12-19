#!/usr/bin/env bash
# tests/skills/fix-1455-test-reviewer-input-contract.sh
# Tests: bin/review-plan-codex, skills/review-tests/scripts/run-codex-review-loop.sh, bin/lib/codex-review-loop/detect-input-error.sh
# Tags: review-tests, input-contract, test-reviewer, feature-2478, scope:issue-specific
# #1455: test-reviewer input contract — prompt injection, INPUT_ERROR exit 4.
# #2478: the detector moved to bin/lib (the loop checks the fallback raw); RT-3 exit 3 runs it via the loop.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"

REVIEW_PLAN_CODEX="$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex"
# The loop finds its siblings from its own location, so the RL cases launch a copy
# of it placed inside the fake checkout that holds the stubs.
LOOP_REL="skills/review-tests/scripts/run-codex-review-loop.sh"
LOOP_SH="$SCRIPT_CHECKOUT_ROOT/$LOOP_REL"
DETECT_SH="$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/detect-input-error.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

_TMPROOT=""
_cleanup() { [ -n "$_TMPROOT" ] && rm -rf "$_TMPROOT"; }
trap _cleanup EXIT
_TMPROOT="$(mktemp -d 2>/dev/null || mktemp -d -t fix1455)"

_np() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi
}

# ─────────────────────────────────────────────────────────
case_begin "review-plan-codex-prompts" "bin/review-plan-codex"

# #2814: the test-review prompt builder moved into this module; the entrypoint sources it and its
# test-review) case arm calls rpc_prompt_test_review, so the contract checks read that function.
REVIEW_ONLY_SH="$SCRIPT_CHECKOUT_ROOT/bin/lib/review-plan-codex/prompts-review-only.sh"
TESTREV_FN=""
[ -f "$REVIEW_ONLY_SH" ] && TESTREV_FN=$(awk '/^rpc_prompt_test_review\(\)/{f=1} f{print} f && /^}$/{exit}' "$REVIEW_ONLY_SH" 2>/dev/null)

# RPC-1: review-plan-codex injects the contract through the sourced test-review builder
TESTREV_ARM=$(awk '/^  test-review\)/{f=1} f && /^  ;;/{exit} f{print}' "$REVIEW_PLAN_CODEX" 2>/dev/null)
if [ -f "$REVIEW_PLAN_CODEX" ] \
  && grep -qF 'source "$SCRIPT_DIR/lib/review-plan-codex/prompts-review-only.sh"' "$REVIEW_PLAN_CODEX" \
  && echo "$TESTREV_ARM" | grep -qE '^[[:space:]]*rpc_prompt_test_review[[:space:]]*$' \
  && echo "$TESTREV_FN" | grep -qF "test-review-input-contract"; then
  pass "RPC-1 bin/review-plan-codex references test-review-input-contract"
else
  fail "RPC-1 bin/review-plan-codex does not reference test-review-input-contract (contract not injected)"
fi

# RPC-2: Contract appears in Round 1 test-review prompt block (static)
# In rpc_prompt_test_review, the else branch (ROUND<2) must include the contract.
if [ -n "$TESTREV_FN" ]; then
  ROUND1_BLOCK=$(echo "$TESTREV_FN" | awk '/^    else$/{f=1} f && /^    fi$/{exit} f{print}')
  if echo "$ROUND1_BLOCK" | grep -qF "test-review-input-contract"; then
    pass "RPC-2 contract appears in Round 1 test-review prompt"
  else
    fail "RPC-2 contract not found in Round 1 test-review prompt block"
  fi
else
  fail "RPC-2 rpc_prompt_test_review not found in bin/lib/review-plan-codex/prompts-review-only.sh"
fi

# RPC-3: Contract appears in Round 2+ test-review prompt block (static)
if [ -n "$TESTREV_FN" ]; then
  ROUND2_BLOCK=$(echo "$TESTREV_FN" | awk '/ROUND.*-ge 2/{f=1} f && /^    else$/{exit} f{print}')
  if echo "$ROUND2_BLOCK" | grep -qF "test-review-input-contract"; then
    pass "RPC-3 contract appears in Round 2+ test-review prompt"
  else
    fail "RPC-3 contract not found in Round 2+ test-review prompt block"
  fi
else
  fail "RPC-3 rpc_prompt_test_review not found in bin/lib/review-plan-codex/prompts-review-only.sh"
fi

# RPC-4: Failure path when contract file is unreadable (codex_core_emit_failed or exit 4)
if [ -n "$TESTREV_FN" ]; then
  CONTRACT_CTX=$(echo "$TESTREV_FN" | grep -B3 -A5 "test-review-input-contract" 2>/dev/null || true)
  if echo "$CONTRACT_CTX" | grep -qE "codex_core_emit_failed|exit 4"; then
    pass "RPC-4 failure path present when contract is unreadable"
  else
    fail "RPC-4 no failure path when contract file is unreadable"
  fi
fi

case_end

# ─────────────────────────────────────────────────────────
case_begin "review-loop-input-error-exit" "skills/review-tests/scripts/run-codex-review-loop.sh"

# Helper: build a fake checkout — the real loop + bin/lib, with stubs for what it shells out to
_build_fake_input_error() {
  local fake
  fake="$(mktemp -d 2>/dev/null || mktemp -d -t fake1455ie)"
  script_checkout_fixture_copy "$fake" bin/lib skills/review-tests/scripts >&2 || return 1
  mkdir -p "$fake/bin" "$fake/hooks/workflow-gate"
  cat > "$fake/bin/run-codex-review-loop" << 'STUB'
#!/usr/bin/env bash
echo "INPUT_ERROR /some/path/to/file.md"
exit 0
STUB
  cat > "$fake/bin/resolve-worktree-path" << 'STUB'
#!/usr/bin/env bash
echo NOSTATE
STUB
  cat > "$fake/bin/resolve-session-id" << 'STUB'
#!/usr/bin/env bash
printf 'sid1455'
STUB
  cat > "$fake/bin/resolve-accepted-tradeoffs-file" << 'STUB'
#!/usr/bin/env bash
echo /dev/null
exit 0
STUB
  chmod +x "$fake/bin/run-codex-review-loop" "$fake/bin/resolve-worktree-path" \
      "$fake/bin/resolve-session-id" "$fake/bin/resolve-accepted-tradeoffs-file"
  printf '%s' "$fake"
}

_build_fake_approved() {
  local fake
  fake="$(mktemp -d 2>/dev/null || mktemp -d -t fake1455ap)"
  script_checkout_fixture_copy "$fake" bin/lib skills/review-tests/scripts >&2 || return 1
  mkdir -p "$fake/bin" "$fake/hooks/workflow-gate"
  cat > "$fake/bin/run-codex-review-loop" << 'STUB'
#!/usr/bin/env bash
echo "APPROVED test coverage is adequate"
exit 0
STUB
  cat > "$fake/bin/resolve-worktree-path" << 'STUB'
#!/usr/bin/env bash
echo NOSTATE
STUB
  cat > "$fake/bin/resolve-session-id" << 'STUB'
#!/usr/bin/env bash
printf 'sid1455'
STUB
  cat > "$fake/bin/resolve-accepted-tradeoffs-file" << 'STUB'
#!/usr/bin/env bash
echo /dev/null
exit 0
STUB
  chmod +x "$fake/bin/run-codex-review-loop" "$fake/bin/resolve-worktree-path" \
      "$fake/bin/resolve-session-id" "$fake/bin/resolve-accepted-tradeoffs-file"
  printf '%s' "$fake"
}

_build_git_repo_1455() {
  local repo
  repo="$(mktemp -d 2>/dev/null || mktemp -d -t repo1455)"
  git -C "$repo" init -q 2>/dev/null
  git -C "$repo" config core.hooksPath /dev/null 2>/dev/null || true
  git -C "$repo" config user.email t@example.com
  git -C "$repo" config user.name Test
  mkdir -p "$repo/tests"
  printf 'echo hi\n' > "$repo/tests/foo.sh"
  git -C "$repo" add tests/foo.sh 2>/dev/null
  printf '%s' "$repo"
}

_run_loop_1455() {
  local plans="$1" fake="$2" repo="$3" ec=0
  # Capture the loop's exit code; `|| true` here would always yield 0.
  ( cd "$repo" && AGENTS_MAIN_ROOT="$fake" SESSION_ID="sid1455" PLANS_DIR="$plans" \
      CLAUDE_CODE_SESSION_ID="sid1455" \
      "$RWT" 40 bash "$fake/$LOOP_REL" >/dev/null 2>&1 ) || ec=$?
  printf '%s' "$ec"
}

if ! command -v git >/dev/null 2>&1; then
  skip "RL tests: git unavailable"
else

PLANS_RL1="$_TMPROOT/plans_rl1"
mkdir -p "$PLANS_RL1"
printf '# draft\n' > "$PLANS_RL1/sid1455-test-review.md"
printf '# outline\n' > "$PLANS_RL1/sid1455-outline.md"
FAKE_RL1="$(_build_fake_input_error)"
REPO_RL1="$(_build_git_repo_1455)"

# RL-1: INPUT_ERROR output from stub -> loop exits 4
RC_RL1="$(_run_loop_1455 "$PLANS_RL1" "$FAKE_RL1" "$REPO_RL1")"
if [ "$RC_RL1" = "4" ]; then
  pass "RL-1 INPUT_ERROR output -> loop exits 4"
else
  fail "RL-1 INPUT_ERROR output should exit 4, got: $RC_RL1"
fi

# RL-2: INPUT_ERROR path printed on stderr
PLANS_RL2="$_TMPROOT/plans_rl2"
mkdir -p "$PLANS_RL2"
printf '# draft\n' > "$PLANS_RL2/sid1455-test-review.md"
printf '# outline\n' > "$PLANS_RL2/sid1455-outline.md"
FAKE_RL2="$(_build_fake_input_error)"
REPO_RL2="$(_build_git_repo_1455)"
STDERR_RL2="$_TMPROOT/stderr_rl2.txt"
( cd "$REPO_RL2" && AGENTS_MAIN_ROOT="$FAKE_RL2" SESSION_ID="sid1455" PLANS_DIR="$PLANS_RL2" \
    CLAUDE_CODE_SESSION_ID="sid1455" \
    "$RWT" 40 bash "$FAKE_RL2/$LOOP_REL" >/dev/null 2>"$STDERR_RL2" ) || true
if [ -f "$STDERR_RL2" ] && grep -qiE "INPUT_ERROR|/some/path" "$STDERR_RL2"; then
  pass "RL-2 INPUT_ERROR path appears on stderr"
else
  fail "RL-2 INPUT_ERROR path not printed on stderr"
fi

# RL-3: INPUT_ERROR does NOT arm the terminal guard
PLANS_RL3="$_TMPROOT/plans_rl3"
mkdir -p "$PLANS_RL3"
printf '# draft\n' > "$PLANS_RL3/sid1455-test-review.md"
printf '# outline\n' > "$PLANS_RL3/sid1455-outline.md"
FAKE_RL3="$(_build_fake_input_error)"
REPO_RL3="$(_build_git_repo_1455)"
_run_loop_1455 "$PLANS_RL3" "$FAKE_RL3" "$REPO_RL3" >/dev/null 2>&1 || true
TERMINAL_MARKER_RL3="$PLANS_RL3/sid1455-test-review-terminal.txt"
if [ ! -f "$TERMINAL_MARKER_RL3" ]; then
  pass "RL-3 INPUT_ERROR does not arm terminal guard (no marker written)"
else
  fail "RL-3 INPUT_ERROR wrongly armed terminal guard (marker should not be written)"
fi

# RL-4: Negative — APPROVED output does NOT exit 4
PLANS_RL4="$_TMPROOT/plans_rl4"
mkdir -p "$PLANS_RL4"
printf '# draft\n' > "$PLANS_RL4/sid1455-test-review.md"
printf '# outline\n' > "$PLANS_RL4/sid1455-outline.md"
FAKE_RL4="$(_build_fake_approved)"
REPO_RL4="$(_build_git_repo_1455)"
RC_RL4="$(_run_loop_1455 "$PLANS_RL4" "$FAKE_RL4" "$REPO_RL4")"
if [ "$RC_RL4" != "4" ]; then
  pass "RL-4 negative: APPROVED output does not exit 4 (rc=$RC_RL4)"
else
  fail "RL-4 negative: APPROVED output must not exit 4"
fi

rm -rf "$FAKE_RL1" "$REPO_RL1" "$FAKE_RL2" "$REPO_RL2" \
       "$FAKE_RL3" "$REPO_RL3" "$FAKE_RL4" "$REPO_RL4" 2>/dev/null || true

fi # git available

case_end

# ─────────────────────────────────────────────────────────
case_begin "detect-input-error-runner" "bin/lib/codex-review-loop/detect-input-error.sh"

# Runs detect-input-error.sh on <file> (or no arg when $1 is empty); echoes rc, stderr to $2.
_run_detect() {
  local file="$1" errf="$2" ec=0
  if [ -n "$file" ]; then
    "$RWT" 15 bash "$DETECT_SH" "$file" >/dev/null 2>"$errf" || ec=$?
  else
    "$RWT" 15 bash "$DETECT_SH" >/dev/null 2>"$errf" || ec=$?
  fi
  printf '%s' "$ec"
}

DI_DIR="$_TMPROOT/detect"
mkdir -p "$DI_DIR"

# DI-1: line-start INPUT_ERROR -> exit 4, offending line on stderr
printf 'Reviewing...\nINPUT_ERROR /xx/y.md\n' > "$DI_DIR/di1.md"
RC_DI1="$(_run_detect "$DI_DIR/di1.md" "$DI_DIR/di1.err")"
if [ "$RC_DI1" = "4" ]; then
  pass "DI-1 line-start INPUT_ERROR -> exit 4"
else
  fail "DI-1 line-start INPUT_ERROR should exit 4, got: $RC_DI1"
fi
if grep -qF "/xx/y.md" "$DI_DIR/di1.err" 2>/dev/null; then
  pass "DI-1a INPUT_ERROR path printed on stderr"
else
  fail "DI-1a INPUT_ERROR path not printed on stderr"
fi

# DI-2: APPROVED output -> exit 0 (non-targeted verdict)
printf 'APPROVED test coverage is adequate\n' > "$DI_DIR/di2.md"
RC_DI2="$(_run_detect "$DI_DIR/di2.md" "$DI_DIR/di2.err")"
if [ "$RC_DI2" = "0" ]; then
  pass "DI-2 APPROVED output -> exit 0"
else
  fail "DI-2 APPROVED output should exit 0, got: $RC_DI2"
fi

# DI-3: INPUT_ERROR only mid-line -> no match, exit 0
printf 'NEEDS_REVISION\n- the reviewer never emitted INPUT_ERROR /xx/y.md here\n' > "$DI_DIR/di3.md"
RC_DI3="$(_run_detect "$DI_DIR/di3.md" "$DI_DIR/di3.err")"
if [ "$RC_DI3" = "0" ]; then
  pass "DI-3 mid-line INPUT_ERROR is not matched -> exit 0"
else
  fail "DI-3 mid-line INPUT_ERROR must not match (want exit 0), got: $RC_DI3"
fi

# DI-3b: empty reviewer output -> exit 0
: > "$DI_DIR/di3b.md"
RC_DI3B="$(_run_detect "$DI_DIR/di3b.md" "$DI_DIR/di3b.err")"
if [ "$RC_DI3B" = "0" ]; then
  pass "DI-3b empty output -> exit 0"
else
  fail "DI-3b empty output should exit 0, got: $RC_DI3B"
fi

# DI-4: missing file -> exit 2; no argument -> exit 2
RC_DI4="$(_run_detect "$DI_DIR/does-not-exist.md" "$DI_DIR/di4.err")"
if [ "$RC_DI4" = "2" ]; then
  pass "DI-4 missing file -> exit 2"
else
  fail "DI-4 missing file should exit 2, got: $RC_DI4"
fi
RC_DI4B="$(_run_detect "" "$DI_DIR/di4b.err")"
if [ "$RC_DI4B" = "2" ]; then
  pass "DI-4b no argument -> exit 2"
else
  fail "DI-4b no argument should exit 2, got: $RC_DI4B"
fi

# DI-5: CRLF line endings still detected
printf 'Reviewing...\r\nINPUT_ERROR /x\r\n' > "$DI_DIR/di5.md"
RC_DI5="$(_run_detect "$DI_DIR/di5.md" "$DI_DIR/di5.err")"
if [ "$RC_DI5" = "4" ]; then
  pass "DI-5 CRLF INPUT_ERROR line -> exit 4"
else
  fail "DI-5 CRLF INPUT_ERROR line should exit 4, got: $RC_DI5"
fi

# DI-6: symmetry — the codex loop uses the same SSOT detector as the CC fallback
if [ -f "$LOOP_SH" ] && grep -qF "detect-input-error.sh" "$LOOP_SH"; then
  pass "DI-6 run-codex-review-loop.sh references detect-input-error.sh"
else
  fail "DI-6 run-codex-review-loop.sh does not reference detect-input-error.sh"
fi

case_end

# ─────────────────────────────────────────────────────────

echo ""
echo "=== fix-1455-test-reviewer-input-contract: PASS=$PASS FAIL=$FAIL ==="
[ "$FAIL" -eq 0 ]
