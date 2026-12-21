#!/usr/bin/env bash
# Tests: tests/hooks/feature-1794-stop-guard-exemptions/helpers/inheritance.sh, tests/bin/feature-2075-append-destination/_lib.sh, tests/hooks/feature-1733-state-event-stream/common.sh, tests/tests/feature-1832-run-all-parallel/_lib.sh, tests/hooks/fix-1633-wf-commit-scope/common.sh
# Tags: TL2, fixture-isolation, fixture-git-guard, bin, scope:issue-specific
# #2450: a split-test fragment or helper launched on its own refuses before touching any repo,
# and an empty variable in the "${VAR:?}" form stops a git write. Every launch runs with CWD in
# a temp fixture repo, and the only claim is that this repo stays unchanged.
# Safety: a file whose first code line is not the refusal is never launched (an unguarded fragment
# may write through empty variables); that is a FAIL here, never a skip.
# TL3 gap: none; the refusal is plain bash behaviour.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
harness_isolate "$TMP_ROOT/iso"
trap 'rm -rf "$TMP_ROOT"' EXIT
unset CLAUDE_CODE_SESSION_ID TEST_FIXTURE_GROUP

G1794="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1794-stop-guard-exemptions"
G2075="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2075-append-destination"
G1733="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1733-state-event-stream"
G1832="$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-1832-run-all-parallel"
G1633="$SCRIPT_CHECKOUT_ROOT/tests/hooks/fix-1633-wf-commit-scope"

# new_fixture <dir> — a repo with one commit and hooks disabled.
new_fixture() {
  harness_git_init "$1"
  git -C "${1:?}" config core.autocrlf false
  git -C "${1:?}" config user.email t@example.com
  git -C "${1:?}" config user.name t
  printf 'seed\n' >"$1/seed.txt"
  git -C "${1:?}" add -A
  git -C "${1:?}" commit -q -m seed
}

FIX="$TMP_ROOT/fixture"
new_fixture "$FIX"

fixture_state() {
  git -C "${FIX:?}" rev-parse HEAD
  git -C "${FIX:?}" status --porcelain --untracked-files=all
}

first_code_line() { grep -v -E '^[[:space:]]*(#|$)' "$1" | head -n 1; }

# refuse_check <label> <file> <fragment|helper> [<TEST_FIXTURE_GROUP value>]
refuse_check() {
  local label="$1" file="$2" kind="$3" prefix want before after out rc=0
  if [ "$kind" = helper ]; then
    prefix='if [ "${BASH_SOURCE[0]}" = "$0" ]'
    want='source only'
  else
    prefix='[ "${TEST_FIXTURE_GROUP:-}" = '
    want='run through the'
  fi
  if [ ! -f "$file" ]; then
    fail "$label: $file is missing"
    return 0
  fi
  case "$(first_code_line "$file")" in
    "$prefix"*) ;;
    *)
      fail "$label: the first code line is not the $kind refusal, so the file was not launched"
      return 0
      ;;
  esac
  before="$(fixture_state)"
  if [ $# -ge 4 ]; then
    out="$(cd "$FIX" && run_with_timeout 60 env TEST_FIXTURE_GROUP="$4" bash "$file" 2>&1)" || rc=$?
  else
    out="$(cd "$FIX" && run_with_timeout 60 env -u TEST_FIXTURE_GROUP bash "$file" 2>&1)" || rc=$?
  fi
  after="$(fixture_state)"
  if [ "$rc" -eq 1 ]; then pass "$label: rc 1"; else fail "$label: rc 1" "got rc=$rc out=$out"; fi
  case "$out" in
    *"$want"*) pass "$label: says '$want'" ;;
    *) fail "$label: says '$want'" "out=$out" ;;
  esac
  if [ "$before" = "$after" ]; then pass "$label: fixture repo unchanged"; else fail "$label: fixture repo unchanged" "before=$before after=$after"; fi
}

case_begin "fragment-refused-2075" "tests/bin/feature-2075-append-destination/_lib.sh"
refuse_check "fragment 2075" "$G2075/skill-static-cases.sh" fragment
case_end

case_begin "fragment-refused-1733" "tests/hooks/feature-1733-state-event-stream/common.sh"
refuse_check "fragment 1733" "$G1733/final-report-step.sh" fragment
case_end

case_begin "fragment-refused-1832" "tests/tests/feature-1832-run-all-parallel/_lib.sh"
refuse_check "fragment 1832" "$G1832/k-dispatcher-lanes.sh" fragment
case_end

case_begin "fragment-refused-1633" "tests/hooks/fix-1633-wf-commit-scope/common.sh"
refuse_check "fragment 1633" "$G1633/shapes.sh" fragment
case_end

case_begin "fragment-refused-1794" "tests/hooks/feature-1794-stop-guard-exemptions/helpers/inheritance.sh"
refuse_check "fragment 1794" "$G1794/x-lifecycle.sh" fragment
case_end

case_begin "wrong-group-refused-2075" "tests/bin/feature-2075-append-destination/_lib.sh"
refuse_check "wrong group 2075" "$G2075/skill-static-cases.sh" fragment other
case_end

case_begin "wrong-group-refused-1733" "tests/hooks/feature-1733-state-event-stream/common.sh"
refuse_check "wrong group 1733" "$G1733/final-report-step.sh" fragment other
case_end

case_begin "wrong-group-refused-1832" "tests/tests/feature-1832-run-all-parallel/_lib.sh"
refuse_check "wrong group 1832" "$G1832/k-dispatcher-lanes.sh" fragment other
case_end

case_begin "wrong-group-refused-1633" "tests/hooks/fix-1633-wf-commit-scope/common.sh"
refuse_check "wrong group 1633" "$G1633/shapes.sh" fragment other
case_end

case_begin "wrong-group-refused-1794" "tests/hooks/feature-1794-stop-guard-exemptions/helpers/inheritance.sh"
refuse_check "wrong group 1794" "$G1794/x-lifecycle.sh" fragment other
case_end

case_begin "helper-refused-1794" "tests/hooks/feature-1794-stop-guard-exemptions/helpers/inheritance.sh"
refuse_check "helper 1794" "$G1794/helpers/inheritance.sh" helper
case_end

case_begin "helper-refused-2075" "tests/bin/feature-2075-append-destination/_lib.sh"
refuse_check "helper 2075" "$G2075/_lib.sh" helper
case_end

case_begin "helper-refused-1733" "tests/hooks/feature-1733-state-event-stream/common.sh"
refuse_check "helper 1733" "$G1733/common.sh" helper
case_end

case_begin "helper-refused-1832" "tests/tests/feature-1832-run-all-parallel/_lib.sh"
refuse_check "helper 1832" "$G1832/_lib.sh" helper
case_end

case_begin "helper-refused-1633" "tests/hooks/fix-1633-wf-commit-scope/common.sh"
refuse_check "helper 1633" "$G1633/common.sh" helper
case_end

# run_add_all <repo-cwd> <git -C argument form> — sources the 2075 helper, empties S10REPO, then
# calls a helper function that stages through the given form; prints output, returns its rc.
run_add_all() {
  (cd "$1" && run_with_timeout 60 env AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT" TMPDIR_BASE="$TMP_ROOT/t2075" \
    bash -c '. "$1"; eval "f2450_add_all() { git -C $2 add -A; }"; S10REPO=; f2450_add_all' _ "$G2075/_lib.sh" "$2" 2>&1)
}

case_begin "empty-var-stops" "tests/bin/feature-2075-append-destination/_lib.sh"
mkdir -p "$TMP_ROOT/t2075"
printf 'new\n' >"$FIX/untracked.txt"
EV_BEFORE="$(fixture_state)"
EV_RC=0
EV_OUT="$(run_add_all "$FIX" '"${S10REPO:?}"')" || EV_RC=$?
EV_AFTER="$(fixture_state)"
if [ "$EV_RC" -ne 0 ]; then pass "empty-var-stops: guarded form exits non-zero"; else fail "empty-var-stops: guarded form exits non-zero" "out=$EV_OUT"; fi
case "$EV_OUT" in
  *S10REPO*) pass "empty-var-stops: names the empty variable" ;;
  *) fail "empty-var-stops: names the empty variable" "out=$EV_OUT" ;;
esac
if [ "$EV_BEFORE" = "$EV_AFTER" ]; then pass "empty-var-stops: fixture repo unchanged"; else fail "empty-var-stops: fixture repo unchanged" "after=$EV_AFTER"; fi
rm -f "$FIX/untracked.txt"
# Control: the bare "$S10REPO" form stages into the CWD repo, so the check above can go red.
CTL="$TMP_ROOT/control"
new_fixture "$CTL"
printf 'new\n' >"$CTL/untracked.txt"
CTL_RC=0
CTL_OUT="$(run_add_all "$CTL" '"$S10REPO"')" || CTL_RC=$?
CTL_STATUS="$(git -C "${CTL:?}" status --porcelain)"
if [ "$CTL_STATUS" = "A  untracked.txt" ]; then pass "empty-var-stops: control bare form writes the CWD repo"; else fail "empty-var-stops: control bare form writes the CWD repo" "rc=$CTL_RC status=$CTL_STATUS out=$CTL_OUT"; fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
