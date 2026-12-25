#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/ref-kind-input.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, security-code, extra-delta, concern-ledger, pwsh-not-required
#
# #2929: the extra delta of security-code. A new finding in it enters the shared ledger under a new ID (path formats:
# feature-2929-extra-delta-findings.sh). The real loop and review-code-codex run; only codex is a mock.
# TL3 gap: no real codex decides what the finding is.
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

OLD_TEXT='unchecked input reaches the shell'
NEW_TEXT='the token is written to the log'
NEW_BODY="$TMPDIR_BASE/body-new.txt"
mk_body "$NEW_BODY" "$(anchored HIGH - reviewed.txt 21 security "$NEW_TEXT")"
# led <text> — "<id> <state>" of the shared-ledger entry with this text.
led() { local f id; f="$(ledger_file x "$SID")"; id="$(id_for_text "$f" "$1")"; printf '%s %s' "$id" "$(entry_field "$f" "$id" "$F_STATE")"; }

case_begin "code-extra-delta-finding-with-a-ledger" "bin/lib/codex-review-loop/ref-kind-input.sh"
new_env
use_repo xd-ledger
# The extra delta is round 3 at the default cap of 2: judged inside the cap, the open HIGH would be exit 6.
RL_CODEX_BODY="$HIGH_BODY" run_loop
assert_eq "precondition: round 1 is NON_APPROVED with C1 open" "1 C1 open" "$LAST_RC $(led "$OLD_TEXT")"
# The close bin/concern-ledger-confirm-fixed makes from codex's reply, without the codex call.
printf 'C1: RESOLVED the input is checked now\n' > "$TMPDIR_BASE/confirm.txt"
( set +u; . "$LIB" && . "$AGENTS_ROOT/bin/lib/concern-ledger/confirm-fixed.sh" && cl_cf_apply "$(ledger_file x "$SID")" "$TMPDIR_BASE/confirm.txt" C1 ) >/dev/null 2>&1
RL_CODEX_BODY="$NONE_BODY" run_loop
assert_eq "precondition: round 2 approves and closes C1" "0 C1 resolved" "$LAST_RC $(led "$OLD_TEXT")"
RL_CODEX_BODY="$NEW_BODY" run_loop
assert_eq "precondition: the third run is the extra delta" "extra-delta" "$(last_row scope)"
assert_eq "a finding in the extra delta is exit 2" "2" "$LAST_RC"
assert_eq "the finding is open under a new ID" "C2 open" "$(led "$NEW_TEXT")"
assert_eq "C1 keeps its text and stays resolved" "C1 resolved" "$(led "$OLD_TEXT")"
case_end

# Round 2 is the cap: judged inside it, a MEDIUM alone would downgrade to APPROVED.
case_begin "code-extra-delta-medium-at-the-cap" "bin/run-codex-review-loop"
new_env
use_repo xd-medium
MED_BODY="$TMPDIR_BASE/body-medium.txt"
mk_body "$MED_BODY" "$(anchored MEDIUM - reviewed.txt 21 security "$NEW_TEXT")"
RL_CODEX_BODY="$NONE_BODY" run_loop
assert_eq "precondition: round 1 approves" "0" "$LAST_RC"
RL_CODEX_BODY="$MED_BODY" run_loop
assert_eq "precondition: the second run is the extra delta" "extra-delta" "$(last_row scope)"
assert_eq "a MEDIUM alone in the extra delta is exit 2" "2" "$LAST_RC"
assert_eq "the MEDIUM is open in the ledger" "C1 open" "$(led "$NEW_TEXT")"
case_end

sc_finish
