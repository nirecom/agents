#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, security-code, extra-delta, dropped-pending, reentry-exit, commit-gate, pwsh-not-required
#
# #2929: security-code. An edit after the spent extra delta is exit 2 with the change left as a pending Dropped
# record, so the accept exit applies and the commit gate blocks until it is used; taking the edit back ends at the
# previous verdict (path formats: feature-2929-extra-delta-spent.sh). Only codex is a mock.
# TL3 gap: the permission dialog on the accept sentinel and a real claude session.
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

gate_cli() { node "$(np "$AGENTS_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js")" "$1" "$SID" review_security "$(np "$RL_REPO")" 2>&1; }

case_begin "code-spent-extra-delta-opens-the-accept-exit" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo xd-spent
gate_cli seed
printf '# Detail\n' > "$PLANS/$SID-detail.md"
run_loop
run_loop
assert_eq "precondition: the extra delta ran and approved" "0 extra-delta" "$LAST_RC $(last_row scope)"
assert_eq "precondition: the gate has nothing against review_security" "open" "$(gate_cli gate)"
cp "$RL_REPO/reviewed.txt" "$TMPDIR_BASE/approved.txt"
run_loop
assert_eq "an edit after the spent extra delta is exit 2" "2" "$LAST_RC"
assert_eq "it starts no reviewer and adds no row" "empty 2" "$(file_state "$LAST_PROMPT") $(nrows)"
assert_eq "the unreviewed change is a pending Dropped record" "state=pending path=reviewed.txt" "$(dropped_state)"
assert_eq "the accept exit the loop names applies" "true dropped-pending" "$(gate_cli exit)"
assert_eq "the commit gate blocks before the approval" "blocked" "$(gate_cli gate)"
cp "$TMPDIR_BASE/approved.txt" "$RL_REPO/reviewed.txt"
RL_EDIT=0 run_loop
assert_eq "taking the edit back returns the previous approval with no reviewer" "0 empty" "$LAST_RC $(file_state "$LAST_PROMPT")"
assert_contains "it is UNCHANGED" "## Codex Review: UNCHANGED" "$LAST_OUT"
assert_eq "it leaves no Dropped record" "state=none" "$(dropped_state)"
assert_eq "the gate opens again" "open" "$(gate_cli gate)"
run_loop
assert_eq "the accept sentinel is applied" "applied" "$(gate_cli accept)"
assert_contains "the Dropped record is accepted" "state=accepted" "$(dropped_state)"
assert_eq "the commit gate passes after the approval" "open" "$(gate_cli gate)"
case_end

sc_finish
