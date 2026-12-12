# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/budget.sh
# Tests: bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, budget, monotonic, scope:issue-specific, pwsh-not-required, TL2
# C2-budget: four rows, re-run while budget-exhausted. The branch stage launches while SECONDS <= M
# (RTB_BUDGET_TOTAL = 227 + M: 45 safety, 2 grace, 150 base reserve, 30 min slice). Rows go by index
# among the not-yet-attempted; a *-slow-* row sleeps M+1 s in the fixture launcher, so a run launches
# exactly one fast and one slow row and the rest are budget-exhausted. Bound: setup + one fast launch
# <= M (about 8 s measured; the INFO lines print it). Sourced by the entrypoint after _lib.sh.

CRB_B_M=15
CRB_B_TOTAL=$((227 + CRB_B_M))

# crb_budget_launcher <ctl-dir> — the branch launcher: logs `branch <basename>` (stamps.log adds the
# epoch), sleeps M+1 s for a *-slow-* test, and fails with exit 1 (fails-alone, so the base decides).
crb_budget_launcher() {
  printf '%s\n' \
    'run_all_exec() {' \
    "  local ctl='$1' b=\"\${1##*/}\"" \
    '  printf "branch %s\n" "$b" >>"$ctl/launch.log"' \
    '  printf "branch %s %s\n" "$b" "$(date +%s)" >>"$ctl/stamps.log"' \
    "  case \"\$b\" in *-slow-*) sleep $((CRB_B_M + 1)) ;; esac" \
    '  RUN_ALL_EXEC_LAUNCHED=1; RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=1; return 1' \
    '}'
}

# crb_budget_count — the budget-exhausted rows in RTB_CLI_OUT.
crb_budget_count() { printf '%s\n' "$RTB_CLI_OUT" | grep -cE '^BASELINE: undetermined[[:space:]]+[^[:space:]]+[[:space:]]+budget-exhausted' || true; }

# crb_budget_branch — the branch launches of launch.log, in order, `|`-joined.
crb_budget_branch() { sed -n 's/^branch //p' "$1/launch.log" 2>/dev/null | tr '\n' '|'; }

# crb_budget_run <label> <cache> <repo> <sid> <ctl> <want-count> <want-branch> <want-rc> [VAR=val] —
# one run with a fresh launch.log and dropped caches; checks the count, the branch launches and the rc.
crb_budget_run() {
  local label="$1" cache="$2" repo="$3" sid="$4" ctl="$5" want_n="$6" want_br="$7" want_rc="$8" n t0
  shift 8
  : >"$ctl/launch.log"
  crb_drop_caches "$cache"
  t0="$(date +%s)"
  crb_run "$cache" "$repo" "$sid" "RTB_BUDGET_TOTAL=$CRB_B_TOTAL" "$@" -- --per-test-timeout 30
  n="$(crb_budget_count)"
  echo "INFO: $label: wall $(( $(date +%s) - t0 ))s; launches at +s: $(awk -v t="$t0" '{ printf "%s=%d ", $2, $3 - t }' "$ctl/stamps.log" 2>/dev/null)"
  : >"$ctl/stamps.log"
  if [ "$n" -eq "$want_n" ]; then
    pass "$label: $want_n budget-exhausted rows"
  else
    fail "$label: want $want_n budget-exhausted rows, got $n ($(cli_baseline_lines))"
  fi
  if [ "$(crb_budget_branch "$ctl")" = "$want_br" ]; then
    pass "$label: the branch launches [$want_br]"
  else
    fail "$label: want branch launches [$want_br], got [$(crb_budget_branch "$ctl")] (run start $t0; stamps: $(tr '\n' '|' <"$ctl/stamps.log" 2>/dev/null))"
  fi
  # A row carried from an earlier run is launched by neither stage: the base runs only these rows too.
  if [ "$(crb_base_launches "$ctl")" = "$want_br" ]; then
    pass "$label: the base launches [$want_br]"
  else
    fail "$label: want base launches [$want_br], got [$(crb_base_launches "$ctl")]"
  fi
  crb_rc "$label: exit $want_rc" "$want_rc"
}

crb_budget_monotonic() {
  local repo="$TMPROOT/repo-budget" ctl="$TMPROOT/ctl-budget" cache sid="crb-bg-$$" t k
  local -a names=(c1-skip.sh c2-slow-skip.sh c3-skip.sh c4-slow-skip.sh) rels=()
  cache="$(cli_case_cache crb-budget)"
  crb_split_repo "$repo" "$ctl" "${names[@]}" || { fail "fixture: budget repo not built"; return 1; }
  crb_budget_launcher "$ctl" >"$repo/bin/lib/run-all-launch.sh"
  git -C "$repo" commit -q -am "budget fixture: the sleeping branch launcher"
  for t in "${names[@]}"; do rels+=("tests/bin/$t"); done
  seed_failing "$sid" "${rels[@]}"
  # Run 1 and the no-progress run get a budget below one slice: nothing launches, every row re-runs.
  crb_budget_run "C2-budget run 1" "$cache" "$repo" "$sid" "$ctl" 4 "" 8 RTB_BUDGET_TOTAL=100
  crb_budget_run "C2-budget no-progress run" "$cache" "$repo" "$sid" "$ctl" 4 "" 10 RTB_BUDGET_TOTAL=100
  crb_has "C2-budget no-progress run: stderr names a stuck row" "NO_PROGRESS: ${rels[0]}"
  crb_budget_run "C2-budget run 2" "$cache" "$repo" "$sid" "$ctl" 2 "c1-skip.sh|c2-slow-skip.sh|" 8
  crb_detail_is "C2-budget run 2: c3-skip is budget-exhausted" "${rels[2]}" undetermined budget-exhausted
  crb_budget_run "C2-budget run 3" "$cache" "$repo" "$sid" "$ctl" 0 "c3-skip.sh|c4-slow-skip.sh|" 0
  for k in 0 1 2 3; do
    crb_detail_is "C2-budget run 3: ${names[k]} is classified at the base" "${rels[k]}" '[a-z-]+' skip-at-base
  done
}
