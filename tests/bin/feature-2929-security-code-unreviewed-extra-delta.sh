#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, extra-delta, dropped, pwsh-not-required
# #2929: the extra-delta round after an approval counts as a review only when the scanner ran to the end. ABSENT and
# PARTIAL both escalate, keep the approved version and leave the edit Dropped; COMPLETE approves.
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

case_begin "extra-delta-needs-a-complete-scan" "bin/lib/codex-review-loop/verdict-dispatch.sh"
for row in "ABSENT|2|kept|state=pending path=reviewed.txt" "PARTIAL|2|kept|state=pending path=reviewed.txt" "COMPLETE|0|advanced|state=none"; do
    IFS='|' read -r exec want version dropped <<< "$row"
    new_env
    use_repo "ue-$exec"
    RL_CODEX_BODY="$NONE_BODY"
    run_loop
    assert_eq "$exec: precondition: round 1 approves" "0" "$LAST_RC"
    APPROVED="$(rec_blob reviewed.txt)"
    printf 'after-approval\n' >> "${RL_REPO:?}/reviewed.txt"
    brief
    scanned "$SCAN_NONE" "$exec"
    assert_eq "$exec: exit" "$want" "$LAST_RC"
    assert_eq "$exec: the row is the extra-delta" "extra-delta" "$(last_row scope)"
    if [ "$version" = kept ]; then WANT_BLOB="$APPROVED"; else WANT_BLOB="$(git -C "${RL_REPO:?}" hash-object reviewed.txt)"; fi
    assert_eq "$exec: the recorded version is $version" "$WANT_BLOB" "$(rec_blob reviewed.txt)"
    assert_eq "$exec: the Dropped record" "$dropped" "$(dropped_state)"
done
case_end

sc_finish
