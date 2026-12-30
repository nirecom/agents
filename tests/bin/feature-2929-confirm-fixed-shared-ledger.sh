#!/usr/bin/env bash
# Tests: bin/lib/concern-ledger/confirm-fixed.sh, bin/concern-ledger-confirm-fixed
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, concern-ledger, confirm-fixed, pwsh-not-required, issue-3109, usage-limit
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

# #3109: with a usage limit in force, a wrong target keeps its own message; a right one is refused before it is built.
new_env
use_repo cf-limited
CID=C1
LED="$(ledger_file "$PLANS" "$SID")"
mkdir -p "${LED%/*}" "$TMPDIR_BASE/cf-stub"
for fmt in review-security-shared odd-format detail-plan; do
    printf 'C1|HIGH|open|1|1|||codex|codex||a concern\n' > "${LED%/*}/$fmt-concern-ledger.txt"
done
printf '{"class":"usage-limit","resetAt":"2099-12-10T00:00:00.000Z"}' > "$WORKFLOW_STATE_DIR/codex-usage-limit"
# A `mktemp` in front of the real one, which records its arguments: body.txt lives in the only `mktemp -d`.
export CF_MKTEMP_LOG="$TMPDIR_BASE/cf-mktemp.log"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$CF_MKTEMP_LOG"\nexec %q "$@"\n' "$(command -v mktemp)" > "$TMPDIR_BASE/cf-stub/mktemp"
chmod +x "$TMPDIR_BASE/cf-stub/mktemp"
FULL_PATH="$TMPDIR_BASE/cf-stub:$FULL_PATH"

case_begin "a-wrong-target-is-named-while-a-usage-limit-holds" "bin/lib/concern-ledger/confirm-fixed.sh"
for row in "odd-format|format odd-format has no confirm target" "detail-plan|plan artifact not found: "; do
    IFS='|' read -r fmt want <<< "$row"
    confirm "$fmt" RESOLVED
    assert_eq "$fmt: exit" "2" "$CF_RC"
    assert_contains "$fmt: the message" "$want" "$(cat "$TMPDIR_BASE/cf-out.txt")"
done
case_end

case_begin "a-right-target-is-refused-before-it-is-built" "bin/concern-ledger-confirm-fixed"
: > "$CF_MKTEMP_LOG"
confirm review-security-shared RESOLVED
assert_eq "exit" "3" "$CF_RC"
assert_contains "the message is the usage limit" "concern-ledger-confirm-fixed: USAGE-LIMIT: codex has reached its usage limit; reviews return to codex automatically after " "$(cat "$TMPDIR_BASE/cf-out.txt")"
assert_eq "codex is not called" "" "$CF_PROMPT"
assert_eq "no work directory is made" "0" "$(grep -cx -- '-d' "$CF_MKTEMP_LOG")"
assert_eq "the concern stays open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
case_end

sc_finish
