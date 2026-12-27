#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/review-groups/run.sh
# Tags: TL2, scope:issue-specific, issue-2929, issue-3337, review-baseline, security-code, delta-review, dropped-pending, commit-gate, pwsh-not-required
# #3337: a changed file whose diff the reviewer did not read keeps its concern, is sent again by the next round,
# and waits for the accept exit once no round is left. The REAL loop and review-code-codex run; only codex is a mock.
# Same rule for a file over the limit: feature-2929-security-code-dropped.sh.
# TL3 gap: no real codex model skips a file; the permission dialog on the accept sentinel.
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

# unread_repo <name> — reviewed.txt and late.txt changed; `reads <path>…` makes the fake codex read only those diffs.
unread_repo() { use_repo "$1"; printf 'late one\n' > "$RL_REPO/late.txt"; git -C "${RL_REPO:?}" add late.txt; }
reads() { CXF_MCP="$(printf 'diff=%s ' "$@")"; export CXF_MCP; }
# scanner_joins <round> — the scanner's clean report joins the codex round: silence of both closes a concern.
scanner_joins() { run_loop --round "$1" --prestaged-report "$SCAN_NONE" --prestaged-producer security-scanner --prestaged-exec PERFORMED; }
gate_cli() { node "$(np "$AGENTS_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js")" "$1" "$SID" review_security "$(np "$RL_REPO")" 2>&1; }

case_begin "unread-path-keeps-its-concern-and-is-sent-again" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
RL_CAP=4
RL_EXTRA=(--base-state RECORDED) # a round over an unrecorded base is PARTIAL anyway
unread_repo up-resend
mk_body "$TMPDIR_BASE/body-late.txt" "$(anchored HIGH - late.txt 1 security 'the late file runs its input')"
RL_CODEX_BODY="$TMPDIR_BASE/body-late.txt"
run_loop
LED="$(ledger_file "$PLANS" "$SID")"
CID="$(id_for_text "$LED" 'the late file runs its input')"
assert_eq "precondition: round 1 raises the HIGH on late.txt" "1 open" "$LAST_RC $(entry_field "$LED" "$CID" "$F_STATE")"
printf 'late two\n' >> "$RL_REPO/late.txt"
RL_CODEX_BODY="$NONE_BODY"
reads reviewed.txt
run_loop
unset CXF_MCP
scanner_joins 2
assert_eq "a round that did not read late.txt does not approve" "1" "$LAST_RC"
assert_eq "its concern stays open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
assert_eq "the unread path is Dropped" "state=pending path=late.txt" "$(dropped_state)"
RL_EDIT=0 run_loop
assert_contains "the unedited re-run sends it again" "+late two" "$(cat "$LAST_PROMPT")"
assert_not_contains "and only it: the path that was read has advanced" "+author edit" "$(cat "$LAST_PROMPT")"
scanner_joins 3
assert_eq "once it is read, silence closes the concern and the round approves" "0 state=none" "$LAST_RC $(dropped_state)"
case_end

case_begin "never-read-path-waits-for-the-accept-exit" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
unread_repo up-accept
gate_cli seed
printf '# Detail\n' > "$PLANS/$SID-detail.md"
reads reviewed.txt
run_loop
assert_eq "precondition: nothing is open, so round 1 ends with late.txt pending" "0 state=pending path=late.txt" "$LAST_RC $(dropped_state)"
run_loop
assert_eq "precondition: the extra delta did not read it either" "extra-delta state=pending path=late.txt" "$(last_row scope) $(dropped_state)"
unset CXF_MCP
RL_EDIT=0 run_loop
assert_eq "no round is left: exit 2 with no reviewer" "2 empty" "$LAST_RC $(file_state "$LAST_PROMPT")"
assert_eq "the accept exit the loop names applies" "true dropped-pending" "$(gate_cli exit)"
assert_eq "the commit gate blocks before the approval" "blocked" "$(gate_cli gate)"
assert_eq "the accept sentinel is applied" "applied" "$(gate_cli accept)"
assert_eq "the commit gate passes after the approval" "open" "$(gate_cli gate)"
case_end

sc_finish
