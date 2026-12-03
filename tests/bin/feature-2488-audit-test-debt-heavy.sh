#!/usr/bin/env bash
# tests/bin/feature-2488-audit-test-debt-heavy.sh
# Tests: bin/lib/run-all-durations.sh, bin/lib/audit-test-debt/heavy.sh
# Tags: TL2, scope:issue-specific, test-debt, audit, durations, heavy-judge
# TL3 gap (what this test does NOT catch):
# - a node dir filled by real run-all runs rather than planted v3 segments
# - an audit run on a host whose token differs from the one that wrote the segments
# Closest-to-action mitigation: heavy.sh only reads; a wrong dir yields tier ? (fail-soft), never a pin.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Assumed interface:
# - run_all_dur_dir prints $RUN_ALL_DUR_DIR when it is set and non-empty, else $(run_all_cache_dir)/durations.
# - bash bin/lib/audit-test-debt/heavy.sh <repo> <dur-dir> <paths-file> prints thj_judge's TSV for the paths,
#   reading segments from <dur-dir> only (it sets RUN_ALL_DUR_DIR for the judge), and exits 0.

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID RUN_ALL_DUR_DIR
export HOME="$ROOT/home" NO_LOG=true RUN_ALL_CACHE_DIR="$ROOT/cache"
mkdir -p "$HOME" "$RUN_ALL_CACHE_DIR"

. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"
HEAVY_REL="bin/lib/audit-test-debt/heavy.sh"

ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]"; fi; }

case_begin "dur-dir-default-is-cache-durations" "bin/lib/run-all-durations.sh"
ck "RUN_ALL_DUR_DIR unset: the cache's durations dir (current behavior)" "$RUN_ALL_CACHE_DIR/durations" "$(run_all_dur_dir)"
ck "RUN_ALL_DUR_DIR empty: still the cache's durations dir" "$RUN_ALL_CACHE_DIR/durations" "$(RUN_ALL_DUR_DIR='' run_all_dur_dir)"
case_end

case_begin "dur-dir-override" "bin/lib/run-all-durations.sh"
NODE_DUR="$ROOT/node-state/durations"
ck "RUN_ALL_DUR_DIR set: that dir" "$NODE_DUR" "$(RUN_ALL_DUR_DIR="$NODE_DUR" run_all_dur_dir)"
case_end

REPO="$ROOT/repo"
harness_git_init "$REPO"
run_all_dur_repo_id "$REPO" >/dev/null
run_all_dur_host_token >/dev/null
RID="$RUN_ALL_DUR_REPO_ID"
TOK="$RUN_ALL_DUR_HOST_TOKEN"
OSA="${RUN_ALL_DUR_OS_ATTR:-fixture}"
# pc <stamp> <key> <secs>... — this repo's PASS|completed rows in one segment of the node dir.
pc() {
  local f k="$2" s
  f="$(printf '%s/dur.%s.%s.20200101T%06d-1.log' "$NODE_DUR" "$RUN_ALL_DUR_SCHEMA" "$TOK" "$1")"
  shift 2
  [ -f "$f" ] || printf '#os %s\n' "$OSA" >"$f"
  for s in "$@"; do printf '%s|%s|PASS|completed|%s\n' "$RID" "$s" "$k" >>"$f"; done
}
# col <path> <n> — column n (1 = path, 2 = tier) of that path's row in $OUT.
col() { [ -f "$OUT" ] && tr -d '\r' <"$OUT" | awk -F '\t' -v p="$1" -v c="$2" 'NR > 1 && $1 == p { print $c; exit }'; }

case_begin "heavy-reads-node-dur-dir" "bin/lib/audit-test-debt/heavy.sh"
if [ ! -f "$SCRIPT_CHECKOUT_ROOT/$HEAVY_REL" ]; then
  fail "heavy.sh exists" "not implemented: $HEAVY_REL"
else
  mkdir -p "$NODE_DUR"
  pc 1 tests/heavy.sh 200 200 200
  pc 1 tests/light.sh 1 1 1
  pc 1 tests/mid.sh 2 2 2
  PF="$ROOT/paths.txt"
  OUT="$ROOT/heavy.tsv"
  printf '%s\n' tests/heavy.sh tests/light.sh tests/mid.sh >"$PF"
  # RUN_ALL_CACHE_DIR/durations holds nothing: a judge reading it would answer ? for every path.
  run_with_timeout 120 bash "$SCRIPT_CHECKOUT_ROOT/$HEAVY_REL" "$REPO" "$NODE_DUR" "$PF" >"$OUT" 2>"$ROOT/heavy.err"
  ck "heavy.sh exits 0" "0" "$?"
  ck "200 s x3 (over HARD 150) is tier HARD" "HARD" "$(col tests/heavy.sh 2)"
  LIGHT="$(col tests/light.sh 2)"
  if [ -n "$LIGHT" ] && [ "$LIGHT" != "HARD" ] && [ "$LIGHT" != "?" ]; then pass "1 s x3 is measured and not HARD"; else fail "1 s x3 is measured and not HARD" "got=[$LIGHT]"; fi
  ck "the cache's own durations dir was not created" "no" "$([ -d "$RUN_ALL_CACHE_DIR/durations" ] && echo yes || echo no)"
fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
