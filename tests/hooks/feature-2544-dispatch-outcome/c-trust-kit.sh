# shellcheck shell=bash
# tests/hooks/feature-2544-dispatch-outcome/c-trust-kit.sh
# Tests: hooks/workflow-run-tests/dispatch-outcome.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, shared-lib, trust-boundary, scope:issue-specific
# Sourced after common.sh by the three trust parents (feature-2544-dispatch-outcome-trust*.sh):
# the one-defect outcome builder and the defect/repair row loop the C fragments share.

F2544_C_OTHER_CWD="$F2544_TMP_ROOT/another-checkout"
mkdir -p "$F2544_C_OTHER_CWD/tests"
F2544_C_OTHER_CWD_N="$(np "$F2544_C_OTHER_CWD")"
F2544_C_ELSEWHERE="$F2544_TMP_ROOT/elsewhere"
mkdir -p "$F2544_C_ELSEWHERE"

# f2544_c_defect <sid> <stem> <kind> — a passing outcome carrying exactly one defect.
f2544_c_defect() {
  local sid="$1" stem="$2"
  f2544_dispatched "$sid" "$stem"
  case "$3" in
    session-mismatch) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' '{"session_id":"f2544-c-someone-else"}' ;;
    no-dispatch-marker) f2544_pass_outcome "$sid" "$stem"; f2544_probe rm "$sid" "$stem.dispatched" ;;
    digest-mismatch) f2544_pass_outcome "$sid" "$stem"; f2544_probe touch "$sid" "$stem.json" "{\"cwd\":\"$F2544_ROOT_N\",\"timeout_seconds\":999}" ;;
    digest-of-other-bytes) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' '{"payload_sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}' ;;
    not-json) f2544_probe touch "$sid" "$stem.outcome.json" '{"schema_version":1,' ;;
    empty-file) f2544_probe touch "$sid" "$stem.outcome.json" '' ;;
    wrong-schema) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' '{"schema_version":99}' ;;
    status-outside-vocabulary) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' '{"status":"green"}' ;;
    worker-without-outcome-scope) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' '{"worker":"commit-push"}' ;;
    payload-session-mismatch)
      f2544_probe touch "$sid" "$stem.json" "{\"cwd\":\"$F2544_ROOT_N\",\"timeout_seconds\":120,\"test_args\":[],\"session_id\":\"f2544-c-someone-else\"}"
      f2544_pass_outcome "$sid" "$stem" ;;
    stem-of-another-dispatch) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' "{\"stem\":\"$F2544_T-2\"}" ;;
    cwd-differs-from-payload) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' "{\"cwd\":\"$F2544_C_OTHER_CWD_N\"}" ;;
    cwd-same-dir-other-spelling) f2544_probe outcome "$sid" "$stem" pass 3 0 '[]' "{\"cwd\":\"$F2544_ROOT_N/\"}" ;;
  esac
}

# f2544_c_untrusted_rows <kind>... — one defect per row, then the repair of that row.
f2544_c_untrusted_rows() {
  local kind sid stem="$F2544_T-1" before
  for kind in "$@"; do
    sid="f2544-c-$kind"
    f2544_ready "$sid"
    f2544_c_defect "$sid" "$stem" "$kind"
    before="$(f2544_events "$sid")"
    f2544_hook_times 3 "$sid" "$F2544_UNRELATED_CMD"
    f2544_ne "C/$kind: run_tests does not complete" "$(f2544_status "$sid")" "complete"
    f2544_eq "C/$kind: three hook calls append no event" "$(f2544_events "$sid")" "$before"
    f2544_eq "C/$kind: no ingested marker" "$(f2544_probe exists "$sid" "$stem.ingested")" "no"
    f2544_eq "C/$kind: the hook stays fail-open (exit 0)" "$F2544_HOOK_RC" "0"

    f2544_dispatched "$sid" "$stem"
    f2544_pass_outcome "$sid" "$stem"
    f2544_hook "$sid" "$F2544_UNRELATED_CMD"
    f2544_eq "C/$kind: repaired — the same session now completes" "$(f2544_status "$sid")" "complete"
  done
}
