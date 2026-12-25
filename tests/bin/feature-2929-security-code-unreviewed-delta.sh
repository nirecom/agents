#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, dropped, pwsh-not-required
# #2929: an ABSENT scanner in an ordinary delta round leaves the verdict to the open concern, but the round reviewed
# nothing: the recorded version stays and the edit is Dropped.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"

case_begin "absent-delta-round-keeps-the-open-concern-verdict" "bin/lib/codex-review-loop/baseline-pass.sh"
for row in "5 1" "2 6"; do
    cap="${row% *}"
    new_env
    use_repo "us-delta-$cap"
    RL_CAP="$cap"
    RL_CODEX_BODY="$HIGH_BODY"
    run_loop
    assert_eq "cap $cap: precondition: round 1 raises a HIGH" "1" "$LAST_RC"
    SEEN="$(rec_blob reviewed.txt)"
    printf 'author-fix\n' >> "${RL_REPO:?}/reviewed.txt"
    brief
    scanned "$SCAN_NONE" ABSENT
    assert_eq "cap $cap: the exit is the open concern's" "${row#* }" "$LAST_RC"
    assert_eq "cap $cap: it is a delta round" "delta" "$(last_row scope)"
    assert_eq "cap $cap: the version does not advance" "$SEEN" "$(rec_blob reviewed.txt)"
    assert_eq "cap $cap: the change is Dropped" "state=pending path=reviewed.txt" "$(dropped_state)"
done
case_end

sc_finish
