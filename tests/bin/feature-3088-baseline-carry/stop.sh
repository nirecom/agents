# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/stop.sh
# Tests: bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, no-progress, scope:issue-specific, pwsh-not-required, TL2
# C5 / C-noprog: the C9 fixture of feature-2431 (test-sleep under --per-test-timeout 1) run twice on
# one session — the second run makes no progress and stops with exit 10 and NO_PROGRESS lines.
# C6 / C6-base: a new HEAD, or a new merge base under the same HEAD, between two runs discards the
# carried classification with one stderr line; every test launches again and exit 10 never fires.
# R5: with no usable merge base nothing is carried; unresolved on both runs, it stops with exit 10.
# Sourced by the entrypoint after _lib.sh; one function per case.

crb_noprog() {
  local repo="$TMPROOT/repo-noprog" cache sid="crb-np-$$"
  cache="$(cli_case_cache crb-noprog)"
  mk_fixture_repo "$repo" >/dev/null || { fail "fixture: no-progress repo not built"; return 1; }
  seed_failing "$sid" "$CRB_SLP"
  crb_run "$cache" "$repo" "$sid"
  crb_rc "C5 run 1: the first budget-exhausted run requests a re-run (exit 8)" 8
  crb_lacks "C5 run 1: no NO_PROGRESS line on a first run" "NO_PROGRESS:"
  crb_run "$cache" "$repo" "$sid"
  crb_rc "C5 run 2: the same interval with no fewer re-runs stops (exit 10)" 10
  crb_has "C5 run 2: stderr names the stuck test on a NO_PROGRESS line" "NO_PROGRESS: $CRB_SLP"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: undetermined[[:space:]]+$CRB_SLP[[:space:]]+budget-exhausted"; then
    pass "C5 run 2: the classification is still reported (budget-exhausted)"
  else
    fail "C5 run 2: want test-sleep budget-exhausted; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  cli_assert_not_completed "C5 run 2" "$sid" "$CRB_SLP"
}

CRB_DSKIP="tests/bin/d-skip.sh" CRB_DODD="tests/bin/d-odd.sh"

# crb_discard_run1 <label> <repo> <ctl> <cache> <sid> — the split fixture with d-skip (skip-at-base,
# a carried row) and d-odd (state-ODD-at-base, a re-run row), run once: exit 8, nothing discarded.
crb_discard_run1() {
  crb_split_repo "$2" "$3" d-skip.sh d-odd.sh || { fail "fixture: $1 repo not built"; return 1; }
  seed_failing "$5" "$CRB_DSKIP" "$CRB_DODD"
  crb_run "$4" "$2" "$5"
  crb_detail_is "$1 run 1: d-skip is skip-at-base (a row the next run would carry)" "$CRB_DSKIP" undetermined skip-at-base
  crb_detail_is "$1 run 1: d-odd is state-ODD-at-base (a re-run row)" "$CRB_DODD" undetermined state-ODD-at-base
  crb_rc "$1 run 1: one re-run request (exit 8)" 8
  crb_lacks "$1 run 1: nothing to discard on a first run" "$CRB_DISCARD"
}

# crb_discard_run2 <label> <cache> <repo> <sid> — the second run after the interval changed: the
# carried classification is discarded on stderr, both rows launch again, and exit 10 never fires.
crb_discard_run2() {
  crb_drop_caches "$2"
  crb_run "$2" "$3" "$4"
  crb_has "$1 run 2: the carried classification is discarded on stderr" "$CRB_DISCARD"
  case "$(crb_rerun_lines)" in
    "$CRB_DSKIP|$CRB_DODD|"|"$CRB_DODD|$CRB_DSKIP|") pass "$1 run 2: every test is re-run on the branch" ;;
    *) fail "$1 run 2: want both tests re-run on the branch, got [$(crb_rerun_lines)]" ;;
  esac
  crb_rc "$1 run 2: a changed interval is never a no-progress stop (exit 8)" 8
  crb_att_is "$1 run 2: d-skip launched again is recorded attempted=true" "$4" "$CRB_DSKIP" true
}

# C6: a new commit moves HEAD; the merge base stays.
crb_discard() {
  local repo="$TMPROOT/repo-discard" ctl="$TMPROOT/ctl-discard" cache sid="crb-dc-$$"
  cache="$(cli_case_cache crb-discard)"
  crb_discard_run1 C6 "$repo" "$ctl" "$cache" "$sid" || return 1
  printf 'moved\n' >"$repo/head2.txt"
  git -C "$repo" add head2.txt
  git -C "$repo" commit -q -m "move HEAD"
  crb_discard_run2 C6 "$cache" "$repo" "$sid"
}

# C6-base: HEAD stays, the merge base moves (origin/main appears at an older main commit, which
# resolve-merge-base prefers over main).
crb_discard_base() {
  local repo="$TMPROOT/repo-discard-base" ctl="$TMPROOT/ctl-discard-base" cache sid="crb-db-$$" head mb1
  cache="$(cli_case_cache crb-discard-base)"
  crb_discard_run1 C6-base "$repo" "$ctl" "$cache" "$sid" || return 1
  head="$(git -C "$repo" rev-parse HEAD)"
  mb1="$(crb_mb_kv "$repo" "$sid" base)"
  git -C "$repo" update-ref refs/remotes/origin/main "$CRB_SPLIT_OLD_BASE"
  if [ "$(git -C "$repo" rev-parse HEAD)" = "$head" ] && [ "$(crb_mb_kv "$repo" "$sid" base)" = "$CRB_SPLIT_OLD_BASE" ] \
    && [ -n "$mb1" ] && [ "$mb1" != "$CRB_SPLIT_OLD_BASE" ] && [ "$(crb_mb_kv "$repo" "$sid" state)" = RESOLVED ]; then
    pass "C6-base fixture: HEAD unchanged, the resolved merge base moved ($mb1 -> $CRB_SPLIT_OLD_BASE)"
  else
    fail "C6-base fixture: want the same HEAD and a new RESOLVED base; base before [$mb1], after [$(crb_mb_kv "$repo" "$sid" base)]"
    return 1
  fi
  crb_discard_run2 C6-base "$cache" "$repo" "$sid"
}

# R5: no usable merge base (no origin/main, no main: HEAD~1 FALLBACK, MB_KEY_BASE empty). Both rows
# settle on the branch (exec-setup-failed, ambiguous-exit-137), so REST=0 and the CLI runs; no carry
# applies and both launch again in run 2, but the base is unresolved on both runs of the same interval
# and the re-run count did not drop, so run 2 stops (exit 10) with merge-base guidance naming RNT-1.
crb_unresolved() {
  local repo="$TMPROOT/repo-unres" ctl="$TMPROOT/ctl-unres" cache sid="crb-un-$$" bf="tests/bin/u-brfail.sh" kl="tests/bin/u-kill.sh"
  cache="$(cli_case_cache crb-unres)"
  crb_split_repo "$repo" "$ctl" u-brfail.sh u-kill.sh || { fail "fixture: unresolved repo not built"; return 1; }
  git -C "$repo" branch -q -m main trunk
  if [ "$(crb_mb_kv "$repo" "$sid" state)" = FALLBACK ]; then
    pass "R5 fixture: the merge base resolves only to the HEAD~1 FALLBACK"
  else
    fail "R5 fixture: want state FALLBACK, got [$(crb_mb_kv "$repo" "$sid" state)]"; return 1
  fi
  seed_failing "$sid" "$bf" "$kl"
  crb_run "$cache" "$repo" "$sid"
  crb_detail_is "R5 run 1: u-brfail settles on the branch (exec-setup-failed)" "$bf" undetermined exec-setup-failed
  crb_detail_is "R5 run 1: u-kill settles on the branch (ambiguous-exit-137)" "$kl" undetermined ambiguous-exit-137
  crb_rc "R5 run 1: a re-run request (exit 8)" 8
  crb_drop_caches "$cache"
  crb_run "$cache" "$repo" "$sid"
  case "$(crb_rerun_lines)" in
    "$bf|$kl|"|"$kl|$bf|") pass "R5 run 2: no carry without a usable base, both tests launch again" ;;
    *) fail "R5 run 2: want both tests re-run on the branch, got [$(crb_rerun_lines)]" ;;
  esac
  crb_rc "R5 run 2: an unresolved base on both runs with no fewer re-runs stops (exit 10)" 10
  crb_has "R5 run 2: stderr names the stuck setup failure on a NO_PROGRESS line" "NO_PROGRESS: $bf"
  crb_has "R5 run 2: stderr points to /run-tests RNT-1" "RNT-1"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qi "merge base"; then
    pass "R5 run 2: stderr names the unresolved merge base"
  else
    fail "R5 run 2: want a merge-base guidance line; rc=$RTB_CLI_RC out(tail): ${RTB_CLI_OUT: -600}"
  fi
}
