#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-pass.sh, bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, dropped, join, pwsh-not-required
# #2929: an ABSENT scanner that joins a finished codex round (--round) takes nothing back: the codex round reviewed
# the change, so its verdict and its recorded version stand.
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

case_begin "absent-scanner-joining-a-codex-round-changes-nothing" "bin/lib/codex-review-loop/verdict-dispatch.sh"
for row in "approved|$NONE_BODY|0" "raised|$HIGH_BODY|1"; do
    IFS='|' read -r name body want <<< "$row"
    new_env
    use_repo "us-join-$name"
    RL_CODEX_BODY="$body"
    run_loop
    assert_eq "$name: precondition: the codex round's exit" "$want" "$LAST_RC"
    SEEN="$(rec_blob reviewed.txt)"
    assert_eq "$name: precondition: its version is recorded" "$(git -C "${RL_REPO:?}" hash-object reviewed.txt)" "$SEEN"
    RL_EXTRA=(--prestaged-report "$SCAN_NONE" --prestaged-producer security-scanner --prestaged-exec ABSENT)
    run_loop --round 1
    RL_EXTRA=()
    assert_eq "$name: the exit stays the codex round's" "$want" "$LAST_RC"
    assert_eq "$name: the version stays" "$SEEN" "$(rec_blob reviewed.txt)"
    assert_eq "$name: nothing is Dropped" "state=none" "$(dropped_state)"
done
case_end

sc_finish
