#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/fallback-coverage.sh
# Tags: TL2, scope:issue-specific, issue-3373, codex-review-loop, cc-fallback, review-baseline, security-code, test-review, pwsh-not-required
# #3373 Step 10: a report that no settle vouches for uses no round, and the error sends the caller back to the brief.
# TL3 gap: no real reviewer subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"

# refused WHY [ROUNDS] — the report in MERGED does not enter, and the round count stays.
refused() {
  enter
  assert_eq "$FORMAT: $1 is refused" "4 ${2:-0}" "$RC $(rounds)"
  assert_match "$FORMAT: $1: the error says to start again from the brief" '[Bb]rief' "$ERR"
}

# one_change FORMAT DIR — one settled run, and each thing the check compares changed alone.
one_change() {
  new_run "$1" "$2/alpha.sh" "$2/beta.sh"
  local ctl="$STATE/$SID.control" settled keep
  local sent="$ctl/$1-review-sent.json" run_dir="$ctl/$1-fallback"
  brief 2
  clean_all
  cp "${G_REP[0]:-/nonexistent}" "$FB_TMP/copy.md" 2>/dev/null
  MERGED="$FB_TMP/copy.md"
  refused "a report before any settle"
  settle COMPLETE
  keep="$MERGED"
  snap "$1"

  enter
  assert_eq "$1: the settled run itself enters ($ERR)" "0 1" "$RC $(rounds)"

  back "$1"
  cp "${keep:-/nonexistent}" "$FB_TMP/copy.md" 2>/dev/null
  MERGED="$FB_TMP/copy.md"
  refused "a copy at another path"

  back "$1"
  MERGED="$keep"
  node "$SCRIPT_CHECKOUT_ROOT/bin/review-rounds" append --session "$SID" --format "$1" --counter-round 1 --exit 1 --verdict NEEDS_REVISION --source codex --run-id 5eed3373 >/dev/null
  assert_eq "precondition: another round came in between" "1" "$(rounds)"
  refused "a run of an earlier round" 1

  back "$1"
  printf '\n' >> "$sent"
  refused "a sent record that changed after the brief"

  back "$1"
  rm -f "${run_dir:?}/run.json" "${run_dir:?}/settled.json"
  refused "a settled report without its run"

  # A new brief over the same tree, with the old settle, sent record and report put back: only the run id differs.
  back "$1"
  settled="$FB_TMP/snap-$1/${run_dir#"$LIVE"/}/settled.json"
  brief 2
  cp "$settled" "$run_dir/settled.json" 2>/dev/null
  cp "$FB_TMP/snap-$1/${sent#"$LIVE"/}" "$sent"
  mkdir -p "$(dirname "${keep:-$FB_TMP/none}")"
  cp "$FB_TMP/copy.md" "${keep:-$FB_TMP/none}"
  refused "the settle of the run before a new brief"
}
case_begin "a-report-that-is-not-the-settled-one-uses-no-round" "bin/lib/codex-review-loop/fallback-coverage.sh"
one_change security-code src
one_change test-review tests
case_end

finish
