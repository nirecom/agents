# shellcheck shell=bash
# tests/bin/feature-3093-window/cli.sh
# Tests: bin/run-tests-baseline
# Tags: run-tests, baseline, cli, timeout, budget, window, scope:issue-specific, pwsh-not-required, TL2
# The real bin/run-tests-baseline with SECONDS=530 and no branch cache: every test meets the branch
# stage's budget-0 exit (limit 403). Only an exceeds-budget BASELINE: line carries the window suffix.
# Reuses feature-3047's eb_cli_build / eb_cli_seed / eb_cli_run; sourced by the entrypoint.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-3093-window" ] || { echo "run through the feature-3093-window entry" >&2; exit 1; }

w3_cli_suffix() {
  local repo="$TMPROOT/repo-w3-cli" cache sid="w3c-$$" bad
  cache="$(cli_case_cache w3)"
  eb_cli_build "$repo" || { fail "fixture: CLI repo not built"; return 1; }
  if eb_cli_seed "$cache" "$repo" tests/bin/t-x.sh 439 FAIL tests/bin/t-x.sh 410 FAIL tests/bin/t-x.sh 340 FAIL \
      tests/bin/t-y.sh 748 FAIL tests/bin/t-z.sh 100 FAIL; then
    pass "setup: duration ledger seeded through run_all_dur_append"
  else
    fail "setup: duration ledger seeding failed"
  fi
  seed_failing "$sid" tests/bin/t-x.sh tests/bin/t-y.sh tests/bin/t-z.sh
  eb_cli_run "$cache" "$repo" "$sid"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qxF "BASELINE: undetermined tests/bin/t-x.sh exceeds-budget ledger_n=3 ledger_max=439 limit=403"; then
    pass "window exceeds (newest 340 hides 439): the line ends with ledger_n=3 ledger_max=439 limit=403"
  else
    fail "want 'BASELINE: undetermined tests/bin/t-x.sh exceeds-budget ledger_n=3 ledger_max=439 limit=403'; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qxF "BASELINE: undetermined tests/bin/t-y.sh exceeds-budget ledger_n=1 ledger_max=748 limit=403"; then
    pass "latest-value exceeds carries the same suffix (ledger_n=1 ledger_max=748)"
  else
    fail "want 'BASELINE: undetermined tests/bin/t-y.sh exceeds-budget ledger_n=1 ledger_max=748 limit=403'; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qxF "BASELINE: undetermined tests/bin/t-z.sh budget-exhausted"; then
    pass "a budget-exhausted line keeps its exact form (no suffix)"
  else
    fail "want 'BASELINE: undetermined tests/bin/t-z.sh budget-exhausted'; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  bad="$(printf '%s\n' "$RTB_CLI_OUT" | grep '^BASELINE' | grep -v ' exceeds-budget ' | grep -F 'ledger_n=')"
  if [ -z "$bad" ]; then pass "no other BASELINE line carries ledger_n="
  else fail "a non-exceeds-budget line carries the suffix: [$bad]"; fi
}

# w3_scope_build <repo> — main: tests/bin/eb-{in,out,und}.sh, each naming its own lib/eb-*.sh header target
# (eb-und.sh also runs an off-allowlist command); feature: main merged, then only lib/eb-in.sh changed.
w3_scope_build() {
  local repo="$1" n
  mk_fixture_repo "$repo" >/dev/null || return 1
  git -C "${repo:?}" checkout -q main
  mkdir -p "$repo/lib"
  for n in in out und; do
    printf 'echo %s\n' "$n" >"$repo/lib/eb-$n.sh"
    printf '#!/usr/bin/env bash\n# Tests: lib/eb-%s.sh\n' "$n" >"$repo/tests/bin/eb-$n.sh"
  done
  printf 'frobnicate-tool --go\n' >>"$repo/tests/bin/eb-und.sh"
  for n in in out und; do printf 'exit 1\n' >>"$repo/tests/bin/eb-$n.sh"; done
  chmod +x "$repo/tests/bin/"eb-*.sh
  git -C "${repo:?}" add -A; git -C "${repo:?}" commit -q -m "exceeds-budget scope base"
  git -C "${repo:?}" checkout -q feature
  git -C "${repo:?}" merge -q --no-edit main
  printf 'echo changed\n' >"$repo/lib/eb-in.sh"
  git -C "${repo:?}" add -A; git -C "${repo:?}" commit -q -m "change the inside test's header target"
}

# w3_scope_run <label> <repo> <sid> <test>... — fresh cache, every test seeded 500 s completed (> 403), then the CLI.
w3_scope_run() {
  local label="$1" repo="$2" sid="$3" cache t args=()
  shift 3
  cache="$(cli_case_cache "$label")"
  for t in "$@"; do args+=("$t" 500 FAIL); done
  eb_cli_seed "$cache" "$repo" "${args[@]}" || fail "$label: duration ledger seeding failed"
  seed_failing "$sid" "$@"
  eb_cli_run "$cache" "$repo" "$sid"
}

# w3_scope_row <label> <test> <scope> [detail] — the row stays <detail> (exceeds-budget) and a BASELINE-SCOPE line names <scope>.
w3_scope_row() {
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: undetermined $2 ${4:-exceeds-budget}( |\$)"; then
    pass "$1: $2 is ${4:-exceeds-budget}"
  else
    fail "$1: no ${4:-exceeds-budget} BASELINE line for $2; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE-SCOPE: $2 $3( |\$)"; then
    pass "$1: BASELINE-SCOPE says $3"
  else
    fail "$1: no 'BASELINE-SCOPE: $2 $3' line ($(cli_baseline_lines))"
  fi
}

# User decision 2026-12-21: an exceeds-budget row blocks only when its scope is inside.
w3_cli_scope() {
  local repo="$TMPROOT/repo-w3-scope" sid st basis
  w3_scope_build "$repo" || { fail "fixture: scope repo not built"; return 1; }
  if [ -n "$(git -C "$repo" diff --name-only main...feature -- lib/eb-in.sh)" ] \
    && [ -z "$(git -C "$repo" diff --name-only main...feature -- lib/eb-out.sh lib/eb-und.sh tests/bin/eb-in.sh tests/bin/eb-out.sh tests/bin/eb-und.sh)" ]; then
    pass "fixture: only the inside test's header target differs from main among the eb files"
  else
    fail "fixture: eb diff is [$(git -C "$repo" diff --name-only main...feature)]"
  fi
  sid="w3si-$$"
  w3_scope_run w3si "$repo" "$sid" tests/bin/eb-in.sh
  w3_scope_row "inside" tests/bin/eb-in.sh inside
  st="$(read_step_field "$sid" run_tests status)"
  if [ "$RTB_CLI_RC" -eq 1 ] && [ "$st" = '"pending"' ]; then pass "inside: the exceeds-budget row blocks (exit 1, run_tests pending)"
  else fail "inside: want exit 1 with run_tests pending; rc=$RTB_CLI_RC status=$st ($(cli_baseline_lines))"; fi
  sid="w3so-$$"
  w3_scope_run w3so "$repo" "$sid" tests/bin/eb-out.sh tests/bin/eb-und.sh
  w3_scope_row "outside" tests/bin/eb-out.sh outside
  w3_scope_row "undeterminable" tests/bin/eb-und.sh undeterminable
  st="$(read_step_field "$sid" run_tests status)"
  basis="$(read_step_field "$sid" run_tests completion_basis)"
  if [ "$RTB_CLI_RC" -eq 0 ] && [ "$st" = '"complete"' ] && [ "$basis" = '"baseline-auto-accepted"' ]; then
    pass "outside + undeterminable: auto as before (exit 0, complete, baseline-auto-accepted)"
  else
    fail "outside + undeterminable: want exit 0, complete, baseline-auto-accepted; rc=$RTB_CLI_RC status=$st basis=$basis ($(cli_baseline_lines))"
  fi
}

# A budget-exhausted (re-run) row is scoped too, so a user accept of it is bound to its scope and digest.
w3_cli_rerun_scope() {
  local repo="$TMPROOT/repo-w3-rerun" sid="w3sr-$$" cache st
  w3_scope_build "$repo" || { fail "fixture: re-run scope repo not built"; return 1; }
  cache="$(cli_case_cache w3sr)"
  eb_cli_seed "$cache" "$repo" tests/bin/eb-in.sh 100 FAIL tests/bin/eb-out.sh 100 FAIL || fail "re-run: duration ledger seeding failed"
  seed_failing "$sid" tests/bin/eb-in.sh tests/bin/eb-out.sh
  eb_cli_run "$cache" "$repo" "$sid"
  w3_scope_row "re-run inside" tests/bin/eb-in.sh inside budget-exhausted
  w3_scope_row "re-run outside" tests/bin/eb-out.sh outside budget-exhausted
  st="$(read_step_field "$sid" run_tests status)"
  if [ "$RTB_CLI_RC" -eq 8 ] && [ "$st" = '"pending"' ]; then pass "re-run: still a re-run request (exit 8, run_tests pending)"
  else fail "re-run: want exit 8 with run_tests pending; rc=$RTB_CLI_RC status=$st ($(cli_baseline_lines))"; fi
}
