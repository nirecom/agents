#!/usr/bin/env bash
# Tests: skills/write-code/scripts/self-check-siblings.sh, skills/write-code/scripts/detect-contract-pins.sh
# Tags: tl1, tl2, static, roundtrip-reduction, skill-orchestration, scope:issue-specific, pwsh-not-required
#
# #1795 (CPR-E2C sibling self-check) / #1796 (contract-pin detection). This pins:
# both scripts exist and are shebang-shaped, and (TL2) each script runs against a
# synthetic input and produces non-empty, structured stdout without crashing.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$SCRIPT_CHECKOUT_ROOT" || exit 1

source "$(dirname "${BASH_SOURCE[0]}")/../lib/harness.sh"

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

SIBLINGS_SCRIPT="skills/write-code/scripts/self-check-siblings.sh"
CONTRACT_SCRIPT="skills/write-code/scripts/detect-contract-pins.sh"

case_begin "scripts-exist-shebang" "skills/write-code/scripts/self-check-siblings.sh"
echo "--- A: both new scripts exist and are shebang-shaped ---"

for f in "$SIBLINGS_SCRIPT" "$CONTRACT_SCRIPT"; do
  if [ -f "$f" ]; then
    pass "A1 $f exists"
  else
    fail "A1 $f missing"
    continue
  fi
  FIRST_LINE="$(head -1 "$f")"
  case "$FIRST_LINE" in
    "#!"*bash*|"#!"*sh*)
      pass "A2 $f has a shebang: $FIRST_LINE"
      ;;
    *)
      fail "A2 $f missing a recognizable shebang, got: $FIRST_LINE"
      ;;
  esac
done

case_end

case_begin "scripts-tl2" "skills/write-code/scripts/detect-contract-pins.sh"
echo ""
echo "--- E (TL2): scripts run against synthetic input and produce structured stdout ---"

if [ -f "$SIBLINGS_SCRIPT" ]; then
  OUT_E1="$(bash "$SIBLINGS_SCRIPT" "added a 1-line pointer to skills/write-code/SKILL.md" "keep SKILL.md within the size cap" 2>&1)"
  RC_E1=$?
  if [ "$RC_E1" -eq 0 ] && [ -n "$OUT_E1" ]; then
    pass "E1 $SIBLINGS_SCRIPT exits 0 with non-empty stdout"
  else
    fail "E1 $SIBLINGS_SCRIPT failed or produced empty stdout (rc=$RC_E1)"
  fi
  if echo "$OUT_E1" | grep -qi "sibling"; then
    pass "E2 $SIBLINGS_SCRIPT output mentions siblings"
  else
    fail "E2 $SIBLINGS_SCRIPT output does not mention siblings"
  fi
else
  fail "E $SIBLINGS_SCRIPT missing — cannot invoke"
fi

if [ -f "$CONTRACT_SCRIPT" ]; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  FAKE_FILE_1="skills/write-code/SKILL.md"
  FAKE_FILE_2="$TMP_DIR/definitely-nonexistent-contract-file-xyz.sh"
  OUT_E3="$(bash "$CONTRACT_SCRIPT" "$FAKE_FILE_1" "$FAKE_FILE_2" 2>&1)"
  RC_E3=$?
  if [ "$RC_E3" -eq 0 ] && [ -n "$OUT_E3" ]; then
    pass "E3 $CONTRACT_SCRIPT exits 0 with non-empty stdout"
  else
    fail "E3 $CONTRACT_SCRIPT failed or produced empty stdout (rc=$RC_E3)"
  fi
  if echo "$OUT_E3" | grep -qi "heuristic"; then
    pass "E4 $CONTRACT_SCRIPT output is phrased as a heuristic, not a proof"
  else
    fail "E4 $CONTRACT_SCRIPT output missing 'heuristic' framing"
  fi
  if echo "$OUT_E3" | grep -qF "$FAKE_FILE_2"; then
    pass "E5 $CONTRACT_SCRIPT flags the synthetic no-test file"
  else
    fail "E5 $CONTRACT_SCRIPT did not flag the synthetic no-test file"
  fi

  # No-args invocation must fail cleanly (usage error), not crash unexpectedly.
  bash "$CONTRACT_SCRIPT" </dev/null >"$TMP_DIR/out_e6" 2>"$TMP_DIR/err_e6"
  RC_E6=$?
  if [ "$RC_E6" -ne 0 ]; then
    pass "E6 $CONTRACT_SCRIPT with no input/args exits non-zero (usage error), not a crash"
  else
    fail "E6 $CONTRACT_SCRIPT with no input/args unexpectedly exited 0"
  fi
else
  fail "E $CONTRACT_SCRIPT missing — cannot invoke"
fi

case_end

case_begin "contract-pins-outside-git-refuses" "skills/write-code/scripts/detect-contract-pins.sh"
echo ""
echo "--- G (#2561): outside any git checkout the script refuses (rc 2) instead of using the CWD ---"
NOGIT_DIR="$(mktemp -d)"
mkdir -p "$NOGIT_DIR/tests"
echo "some-file.sh" > "$NOGIT_DIR/tests/pin.txt"
RC_G1=0
OUT_G1="$(cd "$NOGIT_DIR" && GIT_CEILING_DIRECTORIES="$(dirname "$NOGIT_DIR")" bash "$SCRIPT_CHECKOUT_ROOT/$CONTRACT_SCRIPT" some-file.sh 2>&1)" || RC_G1=$?
if [ "$RC_G1" -eq 2 ] && printf '%s' "$OUT_G1" | grep -qF "run it from a git checkout"; then
  pass "G1 outside git -> rc 2 with the 'run it from a git checkout' message"
else
  fail "G1 outside git: rc=$RC_G1 out=$(printf '%s' "$OUT_G1" | head -2)"
fi
rm -rf "$NOGIT_DIR"
case_end

echo ""
echo "=== feature-1795-1796-write-code-summary: PASS=$PASS FAIL=$FAIL ==="
[ "$FAIL" -eq 0 ]
