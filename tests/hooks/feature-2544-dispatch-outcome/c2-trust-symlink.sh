# shellcheck shell=bash
# tests/hooks/feature-2544-dispatch-outcome/c2-trust-symlink.sh
# Tests: hooks/workflow-run-tests/dispatch-outcome.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, security, trust-boundary, tl2, scope:issue-specific
# Sourced by ../feature-2544-dispatch-outcome-trust-envelope.sh after c-trust-kit.sh.
# Moved out of c-trust.sh for wall time.

# A symlink named like the outcome file is refused even when its target is a valid outcome.
f2544_c_symlink_rejected() {
  local sid="f2544-c-symlink" stem="$F2544_T-1" real got
  f2544_ready "$sid"
  f2544_dispatched "$sid" "$stem"
  f2544_pass_outcome "$sid" "$stem"
  real="$(np "$F2544_C_ELSEWHERE")/real.outcome.json"
  f2544_probe copy "$(f2544_probe file "$sid" "$stem.outcome.json")" "$real"
  got="$(f2544_probe symlink "$sid" "$stem.outcome.json" "$real")"
  if [[ "$got" != "ok" ]]; then
    skip "C/symlink: this host cannot create a file symlink"
    return 0
  fi
  f2544_hook_times 2 "$sid" "$F2544_UNRELATED_CMD"
  f2544_ne "C/symlink: an outcome reached through a symlink does not complete" "$(f2544_status "$sid")" "complete"
  f2544_eq "C/symlink: no ingested marker" "$(f2544_probe exists "$sid" "$stem.ingested")" "no"
  f2544_probe rm "$sid" "$stem.outcome.json"
  f2544_probe copy "$real" "$(f2544_probe file "$sid" "$stem.outcome.json")"
  f2544_hook "$sid" "$F2544_UNRELATED_CMD"
  f2544_eq "C/symlink: repaired — the same bytes as a regular file complete" "$(f2544_status "$sid")" "complete"
}

case_begin "symlinked-outcome-is-rejected" "hooks/workflow-run-tests/dispatch-outcome.js"
f2544_c_symlink_rejected
case_end
