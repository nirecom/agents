#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/prestaged-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, exit-11, pwsh-not-required
# #2929 security review C2/C3: a scanner fallback round is accepted only with the record of the version its
# --fallback-brief showed. Without one it is exit 4 and spends nothing (#3373); an ABSENT scanner reviewed no
# version, so its round records none; a brief left over from before a codex round is never recorded.
# The REAL loop and review-code-codex run; only the codex CLI is a mock.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1

SCAN_HIGH="$TMPDIR_BASE/scan-high.txt"
mk_report "$SCAN_HIGH" "$(anchored HIGH - reviewed.txt 5 security 'unchecked input reaches the shell')"
wt_blob() { git -C "${RL_REPO:?}" hash-object "$1"; }
# assert_refused <name> <rows> — the last run was exit 4, spent no round and recorded nothing new.
assert_refused() {
    assert_eq "$1: exit 4" "4" "$LAST_RC"
    assert_contains "$1: it says no round was spent" "no review round was used" "$LAST_ERR"
    assert_contains "$1: the recovery names --fallback-brief" "--fallback-brief" "$LAST_ERR"
    assert_eq "$1: no row is added" "$2" "$(nrows)"
}
# assert_leftover <name> <rows> — the brief's run no longer settles, and its report is refused when handed over directly.
assert_leftover() {
    assert_contains "$1: the run does not settle" "the version sent for review changed after the brief" "$(fb_settle)"
    FB_RUN=""
    scanned "$SCAN_NONE"
    assert_refused "$1" "$2"
}

case_begin "scanner-round-needs-a-brief-every-time" "bin/lib/codex-review-loop/prestaged-pass.sh"
new_env
RL_CAP=5
use_repo sc-sent
scanned "$SCAN_HIGH"
assert_refused "round 1 without a brief" 0
assert_eq "no round is opened" "0" "$(ctl_count 'review-security-shared-round-*-delta-*.txt')"
assert_eq "no version is recorded" "" "$(rec_blob)"
brief
assert_eq "precondition: the brief exits 0" "0" "$LAST_RC"
SHOWN="$(wt_blob reviewed.txt)"
scanned "$SCAN_HIGH"
assert_eq "the same report is accepted after the brief" "1" "$LAST_RC"
assert_eq "it is round 1: the refused run spent none" "1" "$(last_row round)"
assert_eq "one row" "1" "$(nrows)"
assert_eq "the version shown is recorded" "$SHOWN" "$(rec_blob reviewed.txt)"
printf 'author fix one\n' >> "$RL_REPO/reviewed.txt"
scanned "$SCAN_HIGH"
assert_refused "round 2 on the used-up brief" 1
assert_eq "the record keeps the round 1 version" "$SHOWN" "$(rec_blob reviewed.txt)"
brief
scanned "$SCAN_HIGH"
assert_eq "round 2 is accepted after its own brief" "2" "$(nrows)"
assert_eq "round 2 records its version" "$(wt_blob reviewed.txt)" "$(rec_blob reviewed.txt)"
case_end

case_begin "absent-scanner-records-no-version" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo sc-absent
RL_CAP=5
scanned "$SCAN_HIGH" ABSENT
assert_refused "an ABSENT scanner without a brief" 0
assert_eq "no version is recorded" "" "$(rec_blob)"
brief
scanned "$SCAN_HIGH" ABSENT
assert_eq "an ABSENT round after a brief is recorded" "1" "$(nrows)"
assert_eq "the brief's version is not recorded for it" "" "$(rec_blob)"
scanned "$SCAN_HIGH"
assert_refused "a later round cannot use the brief the ABSENT round had" 1
case_end

case_begin "leftover-brief-does-not-survive-a-codex-round" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo sc-leftover
RL_CAP=5
brief
OLD="$(wt_blob reviewed.txt)"
RL_CODEX_EXIT=3
run_loop
assert_eq "precondition: the codex round fails into the fallback" "3" "$LAST_RC"
assert_leftover "the brief from before the codex round" 0
RL_CODEX_EXIT=0
RL_CODEX_BODY="$HIGH_BODY"
brief
run_loop
assert_eq "precondition: the codex round completes" "1" "$LAST_RC"
assert_eq "a completed codex round records what it sent" "$(wt_blob reviewed.txt)" "$(rec_blob reviewed.txt)"
assert_eq "precondition: that is not the first brief's version" "different" "$([ "$OLD" = "$(rec_blob reviewed.txt)" ] && echo same || echo different)"
printf 'author fix\n' >> "$RL_REPO/reviewed.txt"
assert_leftover "a scanner round after the completed codex round" 1
case_end

sc_finish
