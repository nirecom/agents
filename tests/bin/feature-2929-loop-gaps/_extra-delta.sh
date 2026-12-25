#!/usr/bin/env bash
# tests/bin/feature-2929-loop-gaps/_extra-delta.sh
# Tests: bin/run-codex-review-loop
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, test-infrastructure, pwsh-not-required
# Steps of the tests/bin/feature-2929-extra-delta-finding*.sh tests; sourced after _lib.sh.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_extra-delta.sh: source only" >&2; exit 1; fi

NEW=(NEEDS_REVISION "1. [HIGH] a new gap in the edit")
# approved_with_ledger <sid> <fmt> — round 1 finds old gap (C1), round 2 approves its fix.
approved_with_ledger() {
    st seed "$1"
    reply "$1" "$2" any NEEDS_REVISION "1. [HIGH] old gap"
    edit_input "$1" "$2" ONE
    run_fmt "$1" "$2"
    assert_eq "$2 precondition: round 1 is NON_APPROVED with C1 open" "1 C1 open" "$L_RC $(lrow "$1" "$2" 'old gap')"
    reply "$1" "$2" any APPROVED
    edit_input "$1" "$2" TWO
    run_fmt "$1" "$2"
    assert_eq "$2 precondition: round 2 approves and closes C1" "0 C1 resolved" "$L_RC $(lrow "$1" "$2" 'old gap')"
    # Completing review_tests records the manifest; the next input is then a delta, with no test codex must read in full.
    if [ "$2" = test-review ]; then gate_cli manifest "$1" review_tests; fi
}
# approved_without_ledger <sid> <fmt> — round 1 approves.
approved_without_ledger() {
    st seed "$1"
    reply "$1" "$2" any APPROVED
    edit_input "$1" "$2" ONE
    run_fmt "$1" "$2"
    assert_eq "$2 precondition: round 1 approves with no ledger" "0 missing" "$L_RC $(clf_file_state "$(ledger_of "$1" "$2")")"
}
# extra_codex <sid> <fmt> — the codex extra delta over a new edit, answering with a new finding.
extra_codex() {
    reply "$1" "$2" any "${NEW[@]}"
    edit_input "$1" "$2" THREE
    run_fmt "$1" "$2"
}
# extra_fallback <sid> <fmt> — the same finding through the brief and the prestaged report.
extra_fallback() {
    edit_input "$1" "$2" THREE
    fb_brief "$1" "$2"
    assert_eq "$2: the brief asks for the round-1 form" "0 1" "$L_RC $(brief_round)"
    fb_report "$1" "$2" "${NEW[@]}"
}
# assert_new_finding <sid> <fmt> <new-id> — the extra delta ended exit 2 with the finding open.
assert_new_finding() {
    assert_eq "$2: a finding in the extra delta is exit 2" "2" "$L_RC"
    assert_eq "$2: the finding is open in the ledger under a new ID" "$3 open" "$(lrow "$1" "$2" 'a new gap in the edit')"
    assert_eq "$2: the round is an extra-delta row" "extra-delta" "$(row "$1" "$2" -1 scope)"
}
assert_old_kept() { assert_eq "$2: C1 keeps its text and stays resolved" "C1 resolved" "$(lrow "$1" "$2" 'old gap')"; }
