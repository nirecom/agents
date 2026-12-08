#!/usr/bin/env bash
# feature-1669-remote-ref-delete.sh — #1669 D1: the shared remote-ref delete library (name gate, identity cache, codes).
# Tests: bin/lib/remote-ref-delete.sh
# Tags: scope:issue-specific, merge-to-main, sweep-branches, remote-head, bin, security, TL2
# TL2: the sourced library's functions run in subshells against a fake gh first on PATH
# (feature-1669-remote-ref-delete/_gh-stub.sh); no network. Contract: remote_ref_delete returns
# 0 deleted / 2 invalid-name / 3 repo-unresolved / 4 delete-failed and prints nothing.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1669-remote-ref-delete/_lib.sh"

# TL3 gap (not caught here): the real GitHub REST answer to DELETE repos/<o>/<n>/git/refs/heads/<b>
# (204 on success, 422 "Reference does not exist" on a gone ref) and a real `gh repo view` under the
# user's auth. Closest-to-action mitigation: the MM-3c fail-open WARN line. category: forge-api-shape.

F_TMP="$(make_tmp)"
readonly F_TMP
trap 'cd / || true; rm -rf "$F_TMP"' EXIT
harness_isolate "$F_TMP"
LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/remote-ref-delete.sh"
f1669_stub_init "$F_TMP/stub"
mkdir -p "$F_TMP/cwd"
cd "$F_TMP/cwd" || exit 1

# lib_call <fn> [arg...] — one library function in a fresh subshell; sets RC, OUT, ERR.
# A missing library exits 98, so every assertion reds with that reason instead of a syntax error.
lib_call() {
  (
    # shellcheck source=/dev/null
    . "$LIB" || exit 98
    "$@"
  ) > "$F_TMP/out" 2> "$F_TMP/err"
  RC=$?
  OUT="$(cat "$F_TMP/out")"
  ERR="$(cat "$F_TMP/err")"
}

# two_deletes <a> <b> — both deletes inside one sourced shell; prints both codes.
two_deletes() {
  local a b
  remote_ref_delete "$1"
  a=$?
  remote_ref_delete "$2"
  b=$?
  printf 'RC1=%s RC2=%s\n' "$a" "$b"
}

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$3] got=[$2] rc=${RC:-?} err=[${ERR:-}]"; fi; }

case_begin "library file is present" "bin/lib/remote-ref-delete.sh"
if [ -f "$LIB" ]; then pass "bin/lib/remote-ref-delete.sh exists"; else fail "bin/lib/remote-ref-delete.sh exists" "missing: $LIB"; fi
case_end

case_begin "name gate accepts valid branch names" "bin/lib/remote-ref-delete.sh"
for name in "$F1669_BRANCH" "fix/a.b" "main"; do
  lib_call remote_ref_name_valid "$name"
  check "accepts [$name]" "$RC" "0"
done
case_end

case_begin "name gate rejects names git refuses as a branch" "bin/lib/remote-ref-delete.sh"
for name in "a b" "a..b" "-rf" "../etc" "a~1" "" "release#1" "a%2Fb" "a?b" "a+b"; do
  lib_call remote_ref_name_valid "$name"
  if [ "$RC" -ne 0 ] && [ "$RC" -ne 98 ]; then pass "rejects [$name]"; else fail "rejects [$name]" "rc=$RC err=[$ERR]"; fi
done
case_end

case_begin "invalid name returns 2 before any gh call" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
lib_call remote_ref_delete "a b"
check "rc is 2" "$RC" "2"
check "stdout empty" "$OUT" ""
check "stderr empty" "$ERR" ""
check "no gh call" "$(f1669_log calls.log)" ""
case_end

case_begin "shell metacharacter name is rejected with no gh call and no execution" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
lib_call remote_ref_delete 'x;$(touch PWNED)'
check "rc is 2" "$RC" "2"
check "no gh call" "$(f1669_log calls.log)" ""
if [ -e "$F_TMP/cwd/PWNED" ] || [ -e "$F_TMP/PWNED" ]; then fail "no PWNED file" "the name was executed"; else pass "no PWNED file"; fi
case_end

case_begin "repo identity prints owner/name" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
lib_call remote_ref_repo_identity
check "rc is 0" "$RC" "0"
check "stdout is example/repo" "$OUT" "example/repo"
case_end

case_begin "successful delete returns 0 silently and deletes the heads ref" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
lib_call remote_ref_delete "$F1669_BRANCH"
check "rc is 0" "$RC" "0"
check "stdout empty" "$OUT" ""
check "stderr empty" "$ERR" ""
check "DELETE endpoint" "$(f1669_log deleted.log)" "repos/example/repo/git/refs/heads/$F1669_BRANCH"
check "exactly one DELETE" "$(f1669_count calls.log '(-X ?|--method[ =])DELETE')" "1"
case_end

case_begin "repo view failure returns 3 without a DELETE" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
f1669_flag repo_view.fail
lib_call remote_ref_delete "$F1669_BRANCH"
check "rc is 3" "$RC" "3"
check "stdout empty" "$OUT" ""
check "stderr empty" "$ERR" ""
check "no DELETE" "$(f1669_log deleted.log)" ""
case_end

case_begin "DELETE failure returns 4 silently" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
f1669_flag delete.fail
lib_call remote_ref_delete "$F1669_BRANCH"
check "rc is 4" "$RC" "4"
check "stdout empty" "$OUT" ""
check "stderr empty" "$ERR" ""
case_end

case_begin "repo identity is resolved once per shell" "bin/lib/remote-ref-delete.sh"
f1669_stub_reset
lib_call two_deletes "feature/1669-a" "feature/1669-b"
check "both deletes return 0" "$OUT" "RC1=0 RC2=0"
check "one gh repo view" "$(f1669_count calls.log '^repo view')" "1"
check "two DELETEs" "$(f1669_count deleted.log 'git/refs/heads/feature/1669-[ab]$')" "2"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
