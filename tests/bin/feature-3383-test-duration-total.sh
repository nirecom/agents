#!/usr/bin/env bash
# tests/bin/feature-3383-test-duration-total.sh
# Tests: bin/lib/cron-jobs/test-duration-total.sh
# Tags: TL2, cron-jobs, scope:issue-specific
# TL3 gap (what this test does NOT catch):
# - the total over a ledger that real run-all runs filled
# - the call from the scheduler's environment on a real PC
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMP_ROOT="$(np "$(make_tmp)")"
readonly TMP_ROOT
trap 'rm -rf "${TMP_ROOT:?}"' EXIT
harness_isolate "$TMP_ROOT/iso"
unset RUN_ALL_DUR_DIR GIT_DIR GIT_WORK_TREE
export HOME="$TMP_ROOT/home" USERPROFILE="$TMP_ROOT/home" RUN_ALL_CACHE_DIR="$TMP_ROOT/cache"
mkdir -p "$HOME" "$RUN_ALL_CACHE_DIR"
cd "$TMP_ROOT" || exit 1

# new_repo <case> <file>... — a fresh repo with tests/bin/<file>.sh tracked, and a fresh empty cache; sets REPO.
new_repo() {
  local dir="${TMP_ROOT:?}/${1:?}" f
  shift
  REPO="$dir/repo"
  export RUN_ALL_CACHE_DIR="$dir/cache"
  mkdir -p "$REPO/tests/bin" "$RUN_ALL_CACHE_DIR"
  harness_git_init "${REPO:?}"
  for f in "$@"; do printf '#!/usr/bin/env bash\n# Tests: bin/%s\necho %s\n' "$f" "$f" >"$REPO/tests/bin/$f.sh"; done
  git -C "${REPO:?}" add tests || fail "fixture repo" "git add failed"
}

# record (<file> <secs>)... — one closed ledger segment; a subshell, because the ledger lib memoises the repo.
record() (
  . "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
  . "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"
  run_all_dur_writer_init "$REPO"
  [ "$RUN_ALL_DUR_WRITE_OK" = 1 ] || exit 1
  while [ $# -gt 1 ]; do
    run_all_dur_append "tests/bin/$1.sh" "$2" PASS completed || exit 1
    shift 2
  done
  run_all_dur_close
)

run_total() {
  OUT="$(run_with_timeout 60 bash "$SCRIPT_CHECKOUT_ROOT/bin/lib/cron-jobs/test-duration-total.sh" "$REPO" 2>"$TMP_ROOT/err")"
  RC=$?
  OUT="${OUT//$'\r'/}"
}

# expect_total <ERE of the whole output line> (<file> <secs>)...
expect_total() {
  local want="$1"
  shift
  record "$@" || fail "fixture ledger" "no segment written"
  run_total
  if [ "$RC" -eq 0 ]; then pass "exits 0"; else fail "exits 0" "rc=$RC $(cat "$TMP_ROOT/err")"; fi
  if grep -Eq "^${want}\$" <<<"$OUT"; then pass "$want"; else fail "total" "want=[$want] got=[$OUT]"; fi
}

case_begin "60 minutes over two files" "bin/lib/cron-jobs/test-duration-total.sh"
new_repo sixty a b
expect_total "total_seconds=3600 files=2 missing=0" a 1800 b 1800
case_end

case_begin "one second more" "bin/lib/cron-jobs/test-duration-total.sh"
new_repo over a b
expect_total "total_seconds=3601 files=2 missing=0" a 1800 b 1801
case_end

case_begin "the median of a file's runs" "bin/lib/cron-jobs/test-duration-total.sh"
new_repo median a b
expect_total "total_seconds=350 files=2 missing=0" a 100 a 900 a 300 b 50
case_end

case_begin "a file without a record counts as 0" "bin/lib/cron-jobs/test-duration-total.sh"
new_repo missing a b c
expect_total "total_seconds=42 files=[0-9]+ missing=1" a 40 b 2
case_end

case_begin "no ledger is exit 3, not 0 seconds" "bin/lib/cron-jobs/test-duration-total.sh"
new_repo no-ledger a
run_total
if [ "$RC" -eq 3 ]; then pass "exits 3"; else fail "exits 3" "rc=$RC out=[$OUT]"; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
