#!/usr/bin/env bash
# Tests: bin/lib/concern-ledger/confirm-fixed.sh, bin/concern-ledger-confirm-fixed
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, concern-ledger, confirm-fixed, pwsh-not-required
# #2929: a security-code review keeps its ledger under review-security-shared and its version under security-code.
# After a real loop round, confirm-fixed judges the change since that version under either format name.
# TL3 gap: no real codex judges the fix; the codex CLI is a mock.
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

# confirm <format> <verdict> — one CLI run in the reviewed repo; sets CF_RC and CF_PROMPT.
confirm() {
    printf '%s: %s checked\n' "$CID" "$2" > "$TMPDIR_BASE/cf-reply.txt"
    CF_RC=0
    (
        cd "${RL_REPO:?}" || exit 99
        export HOME="$TMPDIR_BASE" PATH="$FULL_PATH" CODEX_MOCK_EXIT=0
        export CODEX_MOCK_PROMPT="$TMPDIR_BASE/cf-prompt.txt" CODEX_MOCK_BODY="$TMPDIR_BASE/cf-reply.txt"
        bash "$AGENTS_ROOT/bin/concern-ledger-confirm-fixed" --format "$1" --session "$SID" --ids "$CID"
    ) > "$TMPDIR_BASE/cf-out.txt" 2>&1 || CF_RC=$?
    CF_PROMPT="$(cat "$TMPDIR_BASE/cf-prompt.txt" 2>/dev/null)"
    rm -f "$TMPDIR_BASE/cf-prompt.txt"
}

case_begin "shared-format-judges-the-change-since-the-security-code-version" "bin/lib/concern-ledger/confirm-fixed.sh"
new_env
use_repo cf-shared
printf 'reviewed-line\n' >> "${RL_REPO:?}/reviewed.txt"
RL_CODEX_BODY="$HIGH_BODY"
RL_EDIT=0
run_loop
assert_eq "precondition: round 1 raises the HIGH" "1" "$LAST_RC"
LED="$(ledger_file "$PLANS" "$SID")"
CID="$(id_for_text "$LED" 'unchecked input reaches the shell')"
assert_match "precondition: it has an ID" '^C[0-9]+$' "$CID"
assert_eq "precondition: the version is recorded under security-code" "$(git -C "${RL_REPO:?}" hash-object reviewed.txt)" "$(rec_blob reviewed.txt)"
printf 'fix-line\n' >> "${RL_REPO:?}/reviewed.txt"
for row in "security-code|NOT_RESOLVED|1|open" "review-security-shared|NOT_RESOLVED|1|open" "review-security-shared|RESOLVED|0|resolved"; do
    IFS='|' read -r fmt verdict want state <<< "$row"
    confirm "$fmt" "$verdict"
    assert_eq "$fmt $verdict: exit" "$want" "$CF_RC"
    assert_contains "$fmt $verdict: codex judges the fix" "+fix-line" "$CF_PROMPT"
    assert_not_contains "$fmt $verdict: the reviewed change is not in the target" "+reviewed-line" "$CF_PROMPT"
    assert_eq "$fmt $verdict: the concern" "$state" "$(entry_field "$LED" "$CID" "$F_STATE")"
done
case_end

sc_finish
