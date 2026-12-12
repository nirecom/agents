# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/monotonic.sh
# Tests: bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, monotonic, live, scope:issue-specific, pwsh-not-required, TL2
# C2 (many rows, a few classified per run: the re-run count strictly decreases, a carried row is never
# launched again) and C3 with the live batch layers on (a carried row keeps its stored base_observation).
# Both use crb_split_repo: a `<name>.brfail` file in the control dir makes <name> fail before launch on
# the branch (a re-run row); a `*-skip.sh` test is SKIP at the base, so once launched it is classified.
# Sourced by the entrypoint after _lib.sh; one function per case.

# crb_obs <sid> — one `<path>=<base_observation>` line per recorded entry of run_tests.baseline_classification.
CRB_OBS_JS="$TMPROOT/crb-obs.js"
printf '%s\n' '"use strict";' \
  'try {' \
  '  const s = require(process.argv[2] + "/hooks/workflow-state").readState(process.argv[3]);' \
  '  const bc = s && s.steps && s.steps.run_tests && s.steps.run_tests.baseline_classification;' \
  '  const es = bc && Array.isArray(bc.entries) ? bc.entries : null;' \
  '  if (!es) { process.stdout.write("(absent)"); process.exit(0); }' \
  '  process.stdout.write(es.map((e) => e.path + "=" + e.base_observation).join("\n"));' \
  '} catch (err) { process.stdout.write("(absent)"); }' >"$CRB_OBS_JS"
crb_obs() { run_with_timeout 15 node "$(np "$CRB_OBS_JS")" "$AGENTS_WIN" "$1" 2>/dev/null || echo "(absent)"; }

# crb_undetermined_count — the re-run rows (`exec-setup-failed`) in RTB_CLI_OUT; a skip-at-base row is
# also `undetermined` but classified, so it is not counted.
crb_undetermined_count() { printf '%s\n' "$RTB_CLI_OUT" | grep -cE '^BASELINE: undetermined[[:space:]]+[^[:space:]]+[[:space:]]+exec-setup-failed' || true; }

# C2: four failing rows. Run 1 classifies only a-skip and leaves three setup failures; run 2 clears two
# of them, run 3 the last. The re-run count strictly decreases; a classified row is never launched again.
crb_monotonic_counts() {
  local repo="$TMPROOT/repo-mono" ctl="$TMPROOT/ctl-mono" cache sid="crb-m-$$" prev n t k j
  local -a clear=("" "m-b-skip.sh m-c-skip.sh" "m-d-skip.sh")
  local -a names=(m-a-skip.sh m-b-skip.sh m-c-skip.sh m-d-skip.sh) rels=()
  cache="$(cli_case_cache crb-mono)"
  crb_split_repo "$repo" "$ctl" "${names[@]}" || { fail "fixture: monotonic repo not built"; return 1; }
  for t in "${names[@]}"; do rels+=("tests/bin/$t"); done
  seed_failing "$sid" "${rels[@]}"
  : >"$ctl/m-b-skip.sh.brfail"; : >"$ctl/m-c-skip.sh.brfail"; : >"$ctl/m-d-skip.sh.brfail"
  crb_run "$cache" "$repo" "$sid"
  crb_rc "C2 run 1: three rows are not classified (exit 8)" 8
  prev="$(crb_undetermined_count)"
  if [ "$prev" -eq 3 ]; then pass "C2 run 1: three re-run rows"; else fail "C2 run 1: want 3 undetermined rows, got $prev ($(cli_baseline_lines))"; fi
  crb_detail_is "C2 run 1: m-a-skip is classified at the base" "${rels[0]}" '[a-z-]+' skip-at-base
  for k in 2 3; do
    for t in ${clear[k - 1]}; do rm -f "$ctl/$t.brfail"; done
    : >"$ctl/launch.log"
    crb_drop_caches "$cache"
    crb_run "$cache" "$repo" "$sid"
    n="$(crb_undetermined_count)"
    if [ "$n" -lt "$prev" ]; then pass "C2 run $k: re-run rows $n < $prev"; else fail "C2 run $k: want fewer than $prev re-run rows, got $n ($(cli_baseline_lines))"; fi
    prev="$n"
    # Every row classified by an earlier run is carried: neither stage launches it again.
    for j in $(seq 0 $((k == 2 ? 0 : 2))); do
      t="${names[j]}"
      if grep -qF " $t" "$ctl/launch.log" 2>/dev/null; then
        fail "C2 run $k: carried $t was launched again: [$(tr '\n' '|' <"$ctl/launch.log")]"
      else
        pass "C2 run $k: carried $t is not launched again"
      fi
    done
  done
  crb_detail_is "C2 run 3: m-d-skip is classified" "${rels[3]}" '[a-z-]+' skip-at-base
  crb_rc "C2 run 3: nothing left to re-run (exit 0)" 0
}

# C3 with the live layers on: the base batch only covers RERUN rows, so the stored base_observation of
# a carried row must reach the second run's classification unchanged.
crb_monotonic_live() {
  local repo="$TMPROOT/repo-live" ctl="$TMPROOT/ctl-live" cache sid="crb-l-$$" before after
  local a="tests/bin/l-a-skip.sh" b="tests/bin/l-b-skip.sh"
  cache="$(cli_case_cache crb-live)"
  crb_split_repo "$repo" "$ctl" l-a-skip.sh l-b-skip.sh || { fail "fixture: live repo not built"; return 1; }
  seed_failing "$sid" "$a" "$b"
  : >"$ctl/l-b-skip.sh.brfail"
  crb_run "$cache" "$repo" "$sid" RUN_TESTS_BASELINE_DECIDE_LIVE=on
  crb_rc "C3 live run 1: the setup failure keeps a re-run request (exit 8)" 8
  before="$(crb_obs "$sid")"
  if printf '%s\n' "$before" | grep -qxE "$a=(observed|not-observed|not-run|unknown)"; then
    pass "C3 live run 1: l-a-skip has a recorded base_observation ($(printf '%s\n' "$before" | grep -F "$a="))"
  else
    fail "C3 live run 1: want a base_observation for $a; got [$(printf '%s' "$before" | tr '\n' '|')]"
  fi
  rm -f "$ctl/l-b-skip.sh.brfail"
  : >"$ctl/launch.log"
  crb_drop_caches "$cache"
  crb_run "$cache" "$repo" "$sid" RUN_TESTS_BASELINE_DECIDE_LIVE=on
  after="$(crb_obs "$sid")"
  if [ "$(printf '%s\n' "$after" | grep -F "$a=")" = "$(printf '%s\n' "$before" | grep -F "$a=")" ]; then
    pass "C3 live run 2: the carried row keeps its base_observation"
  else
    fail "C3 live run 2: want $(printf '%s\n' "$before" | grep -F "$a="), got [$(printf '%s' "$after" | tr '\n' '|')]"
  fi
  if grep -qF " l-a-skip.sh" "$ctl/launch.log" 2>/dev/null; then
    fail "C3 live run 2: the carried row was launched again"
  else
    pass "C3 live run 2: the carried row is not launched again"
  fi
  crb_rc "C3 live run 2: both rows are classified (exit 0)" 0
}
