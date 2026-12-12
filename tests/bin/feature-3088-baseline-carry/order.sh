# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/order.sh
# Tests: bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, order, scope:issue-specific, pwsh-not-required, TL2
# C2 (a row never launched goes first), C3 for a re-run row, C4 (a setup failure is not an attempt),
# through the fixture launcher of crb_launcher_repo, on one session and two runs:
#   run 1 — t-x (index 0) launches and times out (attempted=1); t-y fails setup (attempted=0);
#   run 2 — t-y must be the first `branch re-run:` line; t-x also fails setup (x-nolaunch), so it is
#           recorded attempted=0 although run 1 launched it.
# Sourced by the entrypoint after _lib.sh; one function per case.

CRB_O_REPO="" CRB_O_CACHE="" CRB_O_CTL="" CRB_O_SID="crb-o-$$"
CRB_TX="tests/bin/t-x.sh" CRB_TY="tests/bin/t-y.sh"

crb_order_setup() {
  CRB_O_REPO="$TMPROOT/repo-order"
  CRB_O_CTL="$TMPROOT/ctl-order"
  CRB_O_CACHE="$(cli_case_cache crb-order)"
  crb_launcher_repo "$CRB_O_REPO" "$CRB_O_CTL" || { fail "fixture: order repo not built"; return 1; }
  seed_failing "$CRB_O_SID" "$CRB_TX" "$CRB_TY"
}

# C4 and the run-1 half of C2.
crb_order_run1() {
  crb_run "$CRB_O_CACHE" "$CRB_O_REPO" "$CRB_O_SID"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: undetermined[[:space:]]+$CRB_TY[[:space:]]+exec-setup-failed"; then
    pass "C4 run 1: the launcher's setup failure is exec-setup-failed"
  else
    fail "C4 run 1: want t-y.sh undetermined exec-setup-failed; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  crb_rc "C4 run 1: two re-run requests (exit 8)" 8
  crb_att_is "C4 run 1: a row that failed before launch is recorded attempted=false" "$CRB_O_SID" "$CRB_TY" false
  crb_att_is "C3 run 1: t-x launched and timed out is recorded attempted=true" "$CRB_O_SID" "$CRB_TX" true
}

crb_order_run2() {
  local first
  : >"$CRB_O_CTL/x-nolaunch"
  : >"$CRB_O_CTL/launch.log"
  crb_drop_caches "$CRB_O_CACHE"
  crb_run "$CRB_O_CACHE" "$CRB_O_REPO" "$CRB_O_SID"
  first="$(crb_rerun_lines)"; first="${first%%|*}"
  if [ "$first" = "$CRB_TY" ]; then
    pass "C2 run 2: t-y (attempted=0 last time) is the first branch re-run"
  else
    fail "C2 run 2: want $CRB_TY first, got order [$(crb_rerun_lines)]"
  fi
  first="$(head -n 1 "$CRB_O_CTL/launch.log" 2>/dev/null)"
  if [ "$first" = "t-y.sh" ]; then
    pass "C2 run 2: the launcher saw t-y.sh first"
  else
    fail "C2 run 2: want the launcher's first call t-y.sh, got [$(tr '\n' '|' <"$CRB_O_CTL/launch.log" 2>/dev/null)]"
  fi
  crb_att_is "C3 run 2: t-x launched last run but not this one is recorded attempted=false" "$CRB_O_SID" "$CRB_TX" false
  crb_att_is "C4 run 2: t-y still never launched is recorded attempted=false" "$CRB_O_SID" "$CRB_TY" false
}

# C2 for the base stage (`for i in $(rtb_carry_order "${RERUN[@]}")`): keys prior attempted (0
# first), measured seconds ascending, index. Three tests on the split fixture, ledger-seeded
# o-a 20s, o-b 50s, o-c 5s; every one that reaches the base reports state-ODD-at-base.
#   run 1 — o-b fails setup on the branch (attempted=0); the base runs o-c before o-a (no prior:
#           measured ascending beats index);
#   run 2 — o-b launches on the branch too; the base runs o-b first (prior attempted=0 beats its
#           50 s), then o-c, o-a.
crb_base_order() {
  local repo="$TMPROOT/repo-border" ctl="$TMPROOT/ctl-border" cache sid="crb-bo-$$" t
  local -a rels=(tests/bin/o-a.sh tests/bin/o-b.sh tests/bin/o-c.sh)
  cache="$(cli_case_cache crb-border)"
  crb_split_repo "$repo" "$ctl" o-a.sh o-b.sh o-c.sh || { fail "fixture: base-order repo not built"; return 1; }
  if crb_seed_durations "$cache" "$repo" "${rels[0]}" 20 FAIL "${rels[1]}" 50 FAIL "${rels[2]}" 5 FAIL; then
    pass "fixture: durations seeded"
  else
    fail "fixture: durations not seeded"; return 1
  fi
  seed_failing "$sid" "${rels[@]}"
  : >"$ctl/o-b.sh.brfail"
  crb_run "$cache" "$repo" "$sid"
  crb_detail_is "C2 base run 1: o-b fails setup on the branch" "${rels[1]}" undetermined exec-setup-failed
  for t in "${rels[0]}" "${rels[2]}"; do
    crb_detail_is "C2 base run 1: $t reaches the base (state-ODD-at-base)" "$t" undetermined state-ODD-at-base
  done
  crb_rc "C2 base run 1: re-run requests (exit 8)" 8
  if [ "$(crb_base_launches "$ctl")" = "o-c.sh|o-a.sh|" ]; then
    pass "C2 base run 1: with no prior the base runs the shortest measured first"
  else
    fail "C2 base run 1: want base launches [o-c.sh|o-a.sh|], got [$(crb_base_launches "$ctl")]"
  fi
  rm -f "$ctl/o-b.sh.brfail"
  : >"$ctl/launch.log"
  crb_drop_caches "$cache"
  crb_run "$cache" "$repo" "$sid"
  for t in "${rels[@]}"; do
    crb_detail_is "C2 base run 2: $t reaches the base (state-ODD-at-base)" "$t" undetermined state-ODD-at-base
  done
  if [ "$(crb_base_launches "$ctl")" = "o-b.sh|o-c.sh|o-a.sh|" ]; then
    pass "C2 base run 2: the row not attempted last run goes first at the base, then shortest measured"
  else
    fail "C2 base run 2: want base launches [o-b.sh|o-c.sh|o-a.sh|], got [$(crb_base_launches "$ctl")]"
  fi
}
