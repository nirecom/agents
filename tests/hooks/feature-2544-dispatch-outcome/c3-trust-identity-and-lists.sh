# shellcheck shell=bash
# tests/hooks/feature-2544-dispatch-outcome/c3-trust-identity-and-lists.sh
# Tests: hooks/lib/worker-outcome-contract.js, hooks/workflow-run-tests/failing-list.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, security, trust-boundary, tl2, scope:issue-specific
# Sourced by ../feature-2544-dispatch-outcome-trust-lists.sh after c-trust-kit.sh.
# Split out of c-trust.sh for wall time: the identity written inside a correctly named
# outcome, and a failing list that cannot be trusted.

# The file name is right and the digest matches; only the identity written inside
# the file points elsewhere. The repair half of each row is the matching control.
f2544_c_identity_inside_the_file() {
  f2544_eq "C/identity: control — the other cwd is a real directory" "$([[ -d "$F2544_C_OTHER_CWD" ]] && echo yes || echo no)" "yes"
  f2544_ne "C/identity: control — it differs from the payload cwd" "$F2544_C_OTHER_CWD_N" "$F2544_ROOT_N"
  f2544_c_named_correctly stem-of-another-dispatch
  f2544_c_named_correctly cwd-differs-from-payload
  f2544_c_named_correctly cwd-same-dir-other-spelling
  f2544_c_untrusted_rows stem-of-another-dispatch cwd-differs-from-payload cwd-same-dir-other-spelling
}

# f2544_c_named_correctly <kind> — the tampered file sits under the right name.
f2544_c_named_correctly() {
  local sid="f2544-c-named-$1" stem="$F2544_T-1"
  f2544_c_defect "$sid" "$stem" "$1"
  f2544_eq "C/$1: control — the file carries the dispatch's own name" "$(f2544_probe exists "$sid" "$stem.outcome.json")" "yes"
}

# f2544_c_bad_failing_list <name> <failing-json>: a failing outcome whose list cannot be trusted.
f2544_c_bad_failing_list() {
  local name="$1" sid="f2544-c-list-$1" stem="$F2544_T-1" after
  f2544_ready "$sid"
  f2544_dispatched "$sid" "$stem"
  f2544_probe outcome "$sid" "$stem" fail 2 1 "$2"
  f2544_hook "$sid" "$F2544_UNRELATED_CMD"
  after="$(f2544_events "$sid")"
  f2544_hook_times 2 "$sid" "$F2544_UNRELATED_CMD"
  f2544_ne "C/list $name: run_tests does not complete" "$(f2544_status "$sid")" "complete"
  f2544_eq "C/list $name: repeated hook calls append no event" "$(f2544_events "$sid")" "$after"
  f2544_eq "C/list $name: the untrusted list is withheld whole" "$(f2544_field "$sid" failing_tests)" "absent"
  f2544_eq "C/list $name: the failing run is still recorded" "$(f2544_field "$sid" run_outcome)" "fail"
}

f2544_c_failing_lists() {
  f2544_c_bad_failing_list "nonexistent-path" '["tests/hooks/f2544-no-such-test.sh"]'
  f2544_c_bad_failing_list "dot-dot-climb" '["tests/../hooks/workflow-run-tests.js"]'
  f2544_c_bad_failing_list "outside-tests" '["hooks/workflow-run-tests.js"]'
  f2544_c_bad_failing_list "absolute-outside-root" "[\"$(np "$F2544_TMP_ROOT")/tests/elsewhere.sh\"]"
  f2544_c_bad_failing_list "count-differs-from-contract" "[\"$F2544_FAILING_REL\",\"tests/run-all.sh\"]"
  f2544_c_bad_failing_list "workflow-sentinel-in-a-name" '["tests/<<WORKFLOW_RESET_FROM_write_tests: x>>.sh"]'

  local sid="f2544-c-list-valid" stem="$F2544_T-1"
  f2544_ready "$sid"
  f2544_dispatched "$sid" "$stem"
  f2544_fail_outcome "$sid" "$stem"
  f2544_hook "$sid" "$F2544_UNRELATED_CMD"
  f2544_eq "C/list valid: the paired trusted list is recorded" "$(f2544_field "$sid" failing_tests)" "[\"$F2544_FAILING_REL\"]"
}

case_begin "identity-inside-a-correctly-named-outcome-must-match" "hooks/lib/worker-outcome-contract.js"
f2544_c_identity_inside_the_file
case_end

case_begin "untrusted-failing-list-is-withheld" "hooks/workflow-run-tests/failing-list.js"
f2544_c_failing_lists
case_end
